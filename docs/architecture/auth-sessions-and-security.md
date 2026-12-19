# MyMediVault — Auth, Sessions & Security

> [!NOTE]
> Complete authentication state machines, two-step Auth Code login, JWT/refresh token rotation & reuse detection, biometric RSA signing, web vs. mobile session rules, forgot-password flow, and Cloudflare IP resolution. Part of [Architecture Index](./README.md).
>
> **Related Architecture Notes:** [System Architecture & Stack](./system-architecture-and-stack.md) · [Data Model & Database Schema](./data-model-and-database-schema.md) · [File Pipeline & Compression Sidecar](./file-pipeline-and-compression-sidecar.md) · [Frontend & Android Architecture](./frontend-and-android-architecture.md)

---

## 1. Account & Auth State Machine

```mermaid
stateDiagram-v2
  [*] --> LoggedOut
  LoggedOut --> AwaitingAuthCode : POST /auth/login (mustChangePassword=false)
  LoggedOut --> MustChangePassword : POST /auth/login (mustChangePassword=true)
  LoggedOut --> AwaitingPasswordReset : POST /auth/forgot-password/verify
  LoggedOut --> Locked : 5 failed attempts (423)
  Locked --> LoggedOut : lockUntil expired OR admin reset
  MustChangePassword --> AwaitingAuthCode : POST /auth/change-password
  AwaitingAuthCode --> Authenticated : POST /auth/login/verify-auth-code
  AwaitingPasswordReset --> LoggedOut : POST /auth/forgot-password/reset
  Authenticated --> Authenticated : POST /auth/refresh-token
  Authenticated --> AuthCodeStaleMobile : 7 days elapsed (mobile only)
  AuthCodeStaleMobile --> Authenticated : POST /auth/session/reverify-auth-code
  AuthCodeStaleMobile --> Authenticated : biometric verify
  Authenticated --> LoggedOut : POST /auth/logout
  Authenticated --> SessionConflict : 3rd mobile device login
  SessionConflict --> LoggedOut : oldest mobile session revoked (email sent)
  Authenticated --> AccountDisabled : admin toggles isActive=false
  AccountDisabled --> LoggedOut : next request returns 401 ACCOUNT_DISABLED
```

---

## 2. Two-Step Login Sequence (Web + Mobile)

Every email/password login requires the immutable 6-digit **Auth Code** as the second factor (SMS gateway is deferred — all OTP flows use email).

```mermaid
sequenceDiagram
  participant C as Client (Web/Mobile)
  participant API as Backend /api/auth
  participant H as Hospital model
  participant S as Session model
  participant R as Redis (native prod / Upstash dev)
  participant E as Brevo/Mailtrap
  participant A as AuditLog

  C->>API: POST /login { identifier, password }
  API->>H: findOne(email or phone)
  H-->>API: hospital doc
  API->>API: bcrypt compare
  alt invalid
    API->>A: LOGIN_FAILED (fire-and-forget)
    API-->>C: 401 / 423 if locked
  else valid
    API->>A: LOGIN_ATTEMPT → LOGIN_SUCCESS
    API->>API: generate tempToken (purpose=AUTH_CODE, 10m)
    alt mustChangePassword
      API-->>C: { requirePasswordChange: true, tempToken }
    else normal
      API-->>C: { tempToken, requireAuthCode: true }
    end
  end
  C->>API: POST /login/verify-auth-code { authCode } Bearer tempToken
  API->>H: compare authCode (immutable)
  API->>S: create Session(hospitalId, deviceId=SHA256(UA), platform, authCodeVerifiedAt=now)
  S-->>API: session._id
  API->>API: sign accessToken (24h, HS256) + refreshToken (365d)
  API->>E: sendNewLoginAlert (if notificationPrefs.newLoginAlert)
  API-->>C: { accessToken, refreshToken (httpOnly cookie) }
  Note over S: mobile: up to 2 sessions, 3rd device evicts oldest (SESSION_CONFLICT)
```

---

## 3. Token Refresh & Rotation (Frontend + Android)

- **JWT pinning:** `utils/jwt.js` pins verification to `HS256` (`algorithms: ["HS256"]`) to prevent `alg: none` and RS256 key-confusion attacks.
- **Refresh token rotation & reuse detection:** Every `/api/auth/refresh-token` rotates the refresh token in place. Replaying a rotated-out token triggers `REFRESH_TOKEN_REUSE`, revoking all active sessions for that hospital and sending a security alert email.

### Frontend Axios Refresh Mutex

```mermaid
sequenceDiagram
  participant UI as React component
  participant AX as axios client
  participant Q as refresh subscriber queue
  participant API as backend /auth/refresh-token

  UI->>AX: GET /patients (expired accessToken)
  AX->>API: request + old token
  API-->>AX: 401
  alt refreshInProgress == false
    AX->>AX: set refreshInProgress = true
    AX->>API: POST /auth/refresh-token (httpOnly cookie)
    alt refresh success
      API-->>AX: { accessToken }
      AX->>Q: resolve all subscribers with new token
      AX->>AX: retry original + queued requests
      AX-->>UI: original 200 response
    else refresh failure (401 or ACCOUNT_DISABLED)
      AX->>AX: clear in-memory access token
      AX->>UI: redirect /login
    end
    AX->>AX: set refreshInProgress = false
  else refreshInProgress == true
    AX->>Q: push { resolve, reject }
    Note over AX,Q: wait for refresh to finish
    Q-->>AX: new token fires subscribers
    AX-->>UI: retry → 200
  end
```

### Android `AuthInterceptor` Refresh Lock

```mermaid
sequenceDiagram
  participant A1 as Request A (GET /patients)
  participant A2 as Request B (concurrent GET)
  participant I as AuthInterceptor
  participant TM as EncryptedSharedPreferences
  participant RC as Bare OkHttpClient (refreshClient)
  participant API as Backend

  A1->>I: chain.proceed(old access token)
  API-->>I: 401
  I->>I: peekBody(1024) — not SESSION_CONFLICT/ACCOUNT_DISABLED/AUTH_CODE_*
  A2->>I: chain.proceed(other request)
  API-->>I: 401 (same old token)
  par Request A acquires lock
    I->>I: synchronized(refreshLock)
    I->>TM: getString("refresh_token")
    TM-->>I: refreshToken
    I->>RC: POST /auth/refresh-token { refreshToken }
    API-->>RC: 200 { accessToken, refreshToken: NEW }
    I->>TM: save new access_token + NEW refresh_token
  and Request B waits on refreshLock
    I->>I: blocks, then checks prefs.access_token != sent
    Note over I: Double-check reuse: skips duplicate refresh call
  end
  I->>API: retry Request A & B with NEW access token → 200
  alt refresh fails (401/network)
    I->>I: broadcast ACTION_SESSION_REVOKED (SESSION_EXPIRED)
    I-->>A1: pass-through 401
  end
```

---

## 4. Android Biometric Login Sequence

RSA-SHA256 signing of a server challenge. The Keystore key is bound to `BIOMETRIC_STRONG` and invalidated on biometric re-enrollment. A successful biometric verify resets the 7-day Auth Code clock.

```mermaid
sequenceDiagram
  participant U as User
  participant L as LoginActivity
  participant TM as TokenManager
  participant B as BiometricHelper
  participant KS as AndroidKeyStore
  participant OS as BiometricPrompt (OS)
  participant API as Backend

  L->>TM: getLastBiometricHospitalId
  TM-->>L: hospitalId
  L->>B: isBiometricEnabled + hasKeyPair(hospitalId)
  B-->>L: true / true
  L->>U: show "Biometric" button
  U->>L: tap
  L->>API: POST /auth/biometric/challenge { identifier, deviceId }
  API-->>L: { challenge, hospitalId serverSide }
  L->>L: assert serverHospitalId == keystore-bound hospitalId
  L->>B: showBiometricPromptForSigning(challenge)
  B->>KS: getKey("hospital_biometric_key_<id>")
  KS-->>B: PrivateKey (Keystore-bound)
  B->>B: sig.initSign(privateKey)
  B->>OS: BiometricPrompt.authenticate(CryptoObject(sig))
  OS->>U: fingerprint / face prompt
  U->>OS: success
  OS-->>B: AuthenticationResult { cryptoObject.signature }
  B->>B: sig.update(challenge) & sig.sign()
  B-->>L: signatureBase64
  L->>API: POST /auth/biometric/verify { hospitalId, deviceId, signature }
  API->>API: verify signature against stored publicKey
  API-->>L: LoginResponse { accessToken, refreshToken, hospital }
  L->>TM: saveTokens + saveHospitalInfo
  L->>U: navigateToDashboard()
```

---

## 5. Session Lifecycle & Web vs. Mobile Rules

| Rule | Web Browser | Android Mobile |
| :--- | :--- | :--- |
| Concurrency | Multi-session (tabs/browsers) | 1 session per `(hospitalId, deviceId)`; 3rd mobile login evicts oldest |
| 7-day Auth Code re-verify | Exempt | Required after 7 days (`401 AUTH_CODE_REQUIRED`) |
| Biometric bypass | N/A | Resets 7-day Auth Code clock |
| Server-side idle revoke | Revoked after **60 min** inactivity (`idleSweep.job.js`, runs every 5 min) | **Exempt** (`isMobile: true`) — backgrounded phones stop heartbeating |

> [!WARNING] Do not lower `IDLE_MS` below 30 minutes
> Web sessions have no background heartbeat. Clinicians reading PDFs or filling long forms make no API calls and would be logged out mid-task if the threshold is tightened.

```mermaid
stateDiagram-v2
  [*] --> Active : createSession on login / biometric
  Active --> Active : refresh (lastSeenAt++ / token rotated)
  Active --> AuthCodeStale : 7d elapsed (mobile only)
  AuthCodeStale --> Active : reverify-auth-code OR biometric
  Active --> Revoked_User : POST /logout
  Active --> Revoked_Admin : admin toggles isActive / force-delete
  Active --> Revoked_Conflict : 3rd mobile login (SESSION_CONFLICT)
  Active --> Revoked_Idle : 60m idle web only (IDLE_TIMEOUT)
  Active --> Revoked_Reuse : rotated refresh token replayed (REFRESH_TOKEN_REUSE)
  Active --> Revoked_AllOthers : POST /revoke-all-others
  Active --> Revoked_Disabled : account isActive=false
  Revoked_User --> Expired : expiresAt reached → TTL delete
  Revoked_Admin --> Expired
  Revoked_Conflict --> Expired
  Revoked_Idle --> Expired
  Revoked_Reuse --> Expired
  Revoked_AllOthers --> Expired
  Revoked_Disabled --> Expired
  Active --> Expired : refreshToken expires at 365d
  Expired --> [*]
```

---

## 6. Forgot Password Flow

Three-step flow (`init` → `verify` → `reset`). Step 1 always returns `200` to prevent account enumeration.

```mermaid
sequenceDiagram
  participant C as Client
  participant API as /auth/forgot-password
  participant H as Hospital
  participant R as Redis
  participant M as Mailer
  participant A as AuditLog

  C->>API: POST /init { identifier }
  API->>H: findOne(email/phone)
  alt found
    API->>R: SET otp:{email} = { hash, attempts:0 } TTL 10m
    API->>M: sendOTPEmail (Brevo or Mailtrap)
    API->>A: PASSWORD_RESET_INIT SUCCESS
  else not found
    API->>A: PASSWORD_RESET_INIT SUCCESS (no leak)
  end
  API-->>C: 200 generic { success: true }

  C->>API: POST /verify { identifier, otp }
  API->>R: GET otp:{email}
  alt match
    API->>R: DEL otp:{email}
    API->>API: tempToken purpose=PASSWORD_RESET (15m)
    API-->>C: 200 { tempToken }
    API->>A: PASSWORD_RESET_VERIFIED SUCCESS
  else mismatch or max attempts (5)
    API-->>C: 401 invalid or exhausted
    API->>A: PASSWORD_RESET_VERIFIED FAILURE
  end

  C->>API: POST /reset { newPassword } Bearer tempToken
  API->>API: bcrypt hash (with password reuse check)
  API->>H: update passwordHash, clear mustChangePassword
  API->>M: sendPasswordChangedEmail
  API->>A: PASSWORD_RESET_COMPLETED
  API-->>C: 200
```

---

## 7. Real Client IP Behind Cloudflare

- `utils/clientIp.js` resolves client IP in order: `CF-Connecting-IP` → `True-Client-IP` → `X-Forwarded-For[0]` → `req.ip`.
- Every controller capturing an IP for audit logs, sessions, or security emails must call `getClientIp(req)` instead of `req.ip`.
- Auth middleware re-runs GeoIP (`ipinfo.io` → `ip-api.com`) when `lastSeenIp` changes (e.g., mobile devices roaming between Wi-Fi and cellular).
