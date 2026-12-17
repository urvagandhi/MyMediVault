# Hospital Subscription, Trial & Auto-Expiry — Findings & Implementation Plan

## 1. Goal & Business Context

MyMediVault is introducing a **B2B hospital subscription model** with **manual offline billing** (payments collected directly into the bank account—no Stripe/Razorpay integration yet).

### Client & Product Requirements
1. **Automatic Expiry Date on Creation:**
   - When a super-admin creates a hospital, the system automatically sets an expiry / due date:
     - **Trial:** `15` or `30` days (configurable by super-admin during creation).
     - **Paid Subscription (Default):** `1 year` from the creation date.
   - If the super-admin does **not** extend the expiry date from the UI before it passes, the hospital automatically transitions to an **expired** state (with optional grace period).
2. **Manual Extension from Admin UI:**
   - Super-admin can extend the due date from the Hospitals directory UI (e.g., `+15 days`, `+1 month`, `+1 year`, or a custom date picker) once bank payment is received.
3. **Expiry Behavior (Read-Only / Restricted Mode vs. Hard Lockout):**
   - Instead of silently locking hospital staff out of login via `isActive = false`, expired hospitals should enter a **Restricted / Read-Only Mode** (or configurable policy) where users can still log in and view existing records, while **downloads, uploads, and creating new patients** are blocked with a clear subscription prompt.
4. **Per-Hospital `mobileSessionLimit` Integration:**
   - Continues to be managed manually by super-admins (no self-service limit changes by hospital users).
   - When a super-admin **lowers** `mobileSessionLimit` below the number of currently active mobile devices, the system should **revoke the oldest excess sessions** rather than leaving over-limit devices active for up to 365 days.

---

## 2. Findings in the Existing Codebase

| Area | Current File & Behavior | Gap / Impact for Subscriptions |
| :--- | :--- | :--- |
| **Hospital Schema** | `backend/src/models/Hospital.js` | Has `isActive: Boolean` (default `true`), `lockUntil: Date` (failed login lockout), and `mobileSessionLimit: Number \| null` (`1..50`, lines 116–121). **No** `subscriptionType`, `subscriptionStatus`, `subscriptionExpiresAt`, or `gracePeriodEndsAt` fields exist. |
| **Auth Middleware** | `backend/src/middleware/auth.js` (`attachHospitalData`, lines 213–218) | Checks `if (!hospital.isActive)` and returns `403 "Hospital account is inactive"`. Does not distinguish between a manual admin ban and an expired subscription. |
| **Patient Routes** | `backend/src/routes/patient.routes.js` (`verifyHospitalActive`, lines 19–35) | Runs on all `/api/patients` routes, queries `Hospital.findById(hospitalId).select("isActive").lean()`, and rejects with `403` if `!hospital.isActive`. Does not differentiate **read** (`GET`) vs. **write/download** (`POST`/`PUT`/`DELETE`/export) operations. |
| **Admin Update & Disable** | `backend/src/controllers/hospitals.controller.js` (`updateHospital`, lines 288–370) | Toggling `isActive` to `false` immediately revokes all active sessions (`revokedReason: "ACCOUNT_DISABLED"`), sends `sendAccountDisabledEmail`, and logs `HOSPITAL_UPDATED` + `PROFILE_PATCHED` audit entries. Also updates `mobileSessionLimit` only when `isAdminCaller && parsedLimit !== null`, **without** revoking excess active sessions if the limit was lowered. |
| **Hospital Registration** | `backend/src/controllers/auth.controller.js` (`registerHospital`, line 118) & `frontend/src/pages/HospitalRegistration.tsx` | Super-admin creates hospitals via `multipart/form-data`. Currently sets `isActive: true` with no trial/subscription type or expiry date. |
| **Session Eviction** | `backend/src/services/token.service.js` (`createSession`) | Enforces `mobileSessionLimit` lazily on mobile login by revoking the oldest active mobile sessions (`revokedReason: "SESSION_LIMIT_EXCEEDED"`). Refresh tokens last up to `365d`, so lowering `mobileSessionLimit` in the admin UI does not affect already-logged-in devices until a new login occurs. |
| **Background Jobs** | `backend/src/jobs/idleSweep.job.js` & `backend/src/index.js` | Scheduled cron/interval pattern exists (`scheduleIdleSweep` imported in `index.js`). No subscription expiry or reminder job exists yet. |
| **Web Frontend** | `frontend/src/pages/HospitalsList.tsx`, `frontend/src/types/auth.ts`, `frontend/src/services/hospitalService.ts` | Super-admin edits `isActive` and `mobileSessionLimit` in `HospitalsList.tsx`. `Hospital` type in `auth.ts` has no subscription/expiry fields. No expiry banner or read-only action gating exists. |
| **Android App** | `android-app/app/src/main/java/com/hospital/management/data/models/Hospital.kt` | `Hospital` data class (lines 6–22) has `isActive: Boolean = true` and `role`, but no subscription/expiry fields. No UI handling for `SUBSCRIPTION_EXPIRED` or disabled download/upload prompts. |

---

## 3. Key Architectural Decisions

### 3.1 Decouple `isActive` from Subscription Expiry
- **`isActive` (Boolean):** Reserved strictly for **manual admin enable/disable** (e.g., suspended for abuse, compliance, or closed account). When `false`, login and all API calls remain completely blocked.
- **Subscription fields (`subscriptionType`, `subscriptionExpiresAt`, `gracePeriodEndsAt`, `subscriptionStatus`):** Govern plan validity and automatic expiry.
- **Why:** If an admin manually disables a hospital (`isActive = false`), extending a subscription date won't accidentally re-enable them. Conversely, an expired hospital can enter **Restricted / Read-Only Mode** without breaking authentication or losing audit clarity.

### 3.2 Expiry Behavior: Restricted / Read-Only Mode (Recommended for Healthcare)
In medical record platforms, an abrupt hard lockout (`isActive = false` on expiry) can block clinicians from checking urgent patient history and create compliance friction. **Recommended lifecycle:**

1. **`active` / `trialing`** (`now <= subscriptionExpiresAt`):
   - Full access to all features (view, search, create patients, upload files, download PDF/ZIP/files).
2. **`grace_period`** (optional, e.g., `subscriptionExpiresAt < now <= gracePeriodEndsAt`, default `0` or `3–7` days):
   - Full access continues, but a **high-visibility warning banner** is shown to all hospital users (*"Subscription expired on `<date>`. Grace period ends in X days — contact your administrator to renew."*).
3. **`expired`** (`now > effectiveExpiry`):
   - **Login & View Allowed:** Users can still log in and browse/search existing patients and folders (`GET /api/patients`, `GET /api/patients/:id`, `GET /api/hospitals/me`).
   - **Mutations & Downloads Blocked (Backend + UI):**
     - Block `POST /api/patients` (create patient), `POST /api/patients/:id/upload` (upload files), `PUT`/`PATCH`/`DELETE` patient/folder mutations, and **download/export endpoints** (`download/pdf`, `download/zip`, signed file download URLs).
     - Return HTTP **`403 Forbidden`** with `errorCode: "SUBSCRIPTION_EXPIRED"`, `message`, and `subscriptionExpiresAt`.
   - **Web & Android UX:**
     - Show a persistent banner at the top of the app.
     - Keep Upload / Add Patient / Download buttons visible (or visibly badged/muted) so tapping them opens a clear modal/dialog: *"Your subscription has expired. Please contact your administrator to renew your subscription."*
   - **Configurable Lockout Mode (`SUBSCRIPTION_EXPIRY_MODE`):**
     - Default: `readonly` (recommended for healthcare).
     - Optional env flag `SUBSCRIPTION_EXPIRY_MODE=lockout`: if the client strictly requires full deactivation on expiry, `attachHospitalData` and `login` can also block `expired` hospitals just like `isActive: false` (while still returning `errorCode: "SUBSCRIPTION_EXPIRED"` so the UI explains *why* they cannot log in).

### 3.3 Route-by-Route Enforcement Matrix (`readonly` mode)

| Action / Endpoint Group | `active` / `trialing` / `grace_period` | `expired` (`readonly`) | `isActive: false` (Admin Ban) |
| :--- | :--- | :--- | :--- |
| Login / Refresh Token / Logout | Allowed | Allowed | **Blocked** (`403` Account Inactive) |
| View Profile (`GET /api/hospitals/me`) | Allowed | Allowed | **Blocked** |
| View / Search Patients & Folders (`GET /api/patients*`) | Allowed | Allowed | **Blocked** |
| Create / Edit / Delete Patient or Folder | Allowed | **Blocked** (`403 SUBSCRIPTION_EXPIRED`) | **Blocked** |
| Upload Documents / Presign Upload | Allowed | **Blocked** (`403 SUBSCRIPTION_EXPIRED`) | **Blocked** |
| Download PDF / ZIP / Individual Files | Allowed | **Blocked** (`403 SUBSCRIPTION_EXPIRED`) | **Blocked** |
| Super-Admin Routes (`role === "admin"`) | Allowed | Allowed (Admins exempt) | N/A |

### 3.4 Future Payment Gateway Readiness
Because `resolveSubscriptionState()` only reads `Hospital.subscriptionExpiresAt` and `gracePeriodEndsAt`, adding Razorpay/Stripe later will **not** require rewriting middleware, Android, or frontend gating—only adding webhook handlers that update `subscriptionExpiresAt` and `subscriptionType`.

### 3.5 Lowering `mobileSessionLimit`: Immediate Excess Session Revocation
- **When `mobileSessionLimit` is lowered** in `PUT /api/hospitals/:id` (e.g., from `5` down to `2` while 4 devices are logged in):
  - **Immediate revocation (Recommended):** Query active mobile sessions for that `hospitalId` sorted by **most recently active first** (`lastSeenAt: -1, createdAt: -1`), keep the top `newLimit` sessions, and revoke the remaining oldest sessions with `isActive: false, revokedReason: "SESSION_LIMIT_EXCEEDED"`.
  - Send push notification + email to the revoked devices (reusing the existing `sendSessionRevokedEmail` / push flow).
  - **Why:** Mobile refresh tokens are valid for 365 days; lazy-only eviction would let excess devices stay logged in indefinitely until someone manually logs in on a new device.

---

## 4. Proposed Implementation

### 4.1 Data Model (`backend/src/models/Hospital.js`)

Add the following fields to `hospitalSchema`:

```js
// Subscription & Trial Management (manual bank-transfer billing)
subscriptionType: {
  type: String,
  enum: ["trial", "subscription"],
  default: "subscription",
},
subscriptionStartsAt: {
  type: Date,
  default: Date.now,
},
subscriptionExpiresAt: {
  type: Date,
  default: null, // null = legacy/unbounded until backfilled, or set on creation
},
gracePeriodEndsAt: {
  type: Date,
  default: null,
},
subscriptionNotes: {
  type: String,
  trim: true,
  maxlength: 500,
  default: "", // e.g., "Bank ref #12345 - 1 year renewal"
},
lastExpiryReminderDays: {
  type: Number,
  default: null, // Tracks last reminder milestone sent (e.g. 15, 7, 3, 1, 0) to prevent duplicates
},
```

Add a shared helper `backend/src/utils/subscription.js`:

```js
export const resolveSubscriptionState = (hospital, now = new Date()) => {
  // Admins are never restricted by hospital subscription expiry
  if (hospital?.role === "admin") {
    return { status: "active", isExpired: false, inGracePeriod: false, daysRemaining: null };
  }

  const expiresAt = hospital?.subscriptionExpiresAt ? new Date(hospital.subscriptionExpiresAt) : null;
  if (!expiresAt) {
    // Legacy hospitals created before this feature (until backfilled)
    return { status: "active", isExpired: false, inGracePeriod: false, daysRemaining: null };
  }

  const graceEndsAt = hospital?.gracePeriodEndsAt ? new Date(hospital.gracePeriodEndsAt) : null;
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysRemaining = Math.ceil((expiresAt.getTime() - now.getTime()) / msPerDay);

  if (now <= expiresAt) {
    const status = hospital.subscriptionType === "trial" ? "trialing" : "active";
    return { status, isExpired: false, inGracePeriod: false, daysRemaining, expiresAt };
  }

  if (graceEndsAt && now <= graceEndsAt) {
    return { status: "grace_period", isExpired: false, inGracePeriod: true, daysRemaining, expiresAt, graceEndsAt };
  }

  return { status: "expired", isExpired: true, inGracePeriod: false, daysRemaining, expiresAt };
};
```

---

### 4.2 Backend Endpoints, Middleware & Jobs

| File | Change |
| :--- | :--- |
| **`backend/src/utils/subscription.js`** *(new)* | Implement `resolveSubscriptionState(hospital)`, `computeDefaultExpiry(type, daysOrYears)` (e.g., `trial` → `+15` or `+30` days; `subscription` → `+1 year` from `now`), and `getHospitalSubscriptionSummary(hospital)` for API responses. |
| **`backend/src/routes/auth.routes.js`** | Validate optional `subscriptionType` (`"trial" \| "subscription"`), `trialDays` (`1..90`), and `subscriptionExpiresAt` (ISO date) on `POST /api/auth/register-hospital`. |
| **`backend/src/controllers/auth.controller.js`** (`registerHospital`) | Default `subscriptionType` to `"subscription"` and `subscriptionExpiresAt` to `now + 1 year` (or `now + trialDays` when `"trial"` is selected). Include `subscription` summary in login, refresh-token, and `/me` responses. |
| **`backend/src/controllers/auth.controller.js`** (`registerSelfService`) | Default self-registered hospitals to `subscriptionType: "trial"` and `subscriptionExpiresAt: now + 15 days` (configurable via env `DEFAULT_TRIAL_DAYS=15`). |
| **`backend/src/middleware/subscription.js`** *(new)* | Export `requireActiveSubscription`: reads `req.hospital` (or fetches `role, subscriptionType, subscriptionExpiresAt, gracePeriodEndsAt`), evaluates `resolveSubscriptionState(hospital)`. If `isExpired`, responds with `403` and `{ success: false, errorCode: "SUBSCRIPTION_EXPIRED", message: "...", subscriptionExpiresAt }`. |
| **`backend/src/routes/patient.routes.js`** | Keep `verifyHospitalActive` (`isActive`) on all routes. Apply `requireActiveSubscription` **only** to write, upload, and download routes (`POST /`, `PUT`/`PATCH`/`DELETE`, `POST /*/upload`, `download/pdf`, `download/zip`, file download URLs), leaving `GET /api/patients` and `GET /api/patients/:patientId` accessible in Read-Only mode. |
| **`backend/src/controllers/hospitals.controller.js`** (`updateHospital`) | Allow **admin only** (`!req.isSelf`) to update `subscriptionType`, `subscriptionExpiresAt`, `gracePeriodEndsAt`, and `subscriptionNotes`. Reset `lastExpiryReminderDays = null` whenever `subscriptionExpiresAt` is extended into the future. Record all changes in `AuditLog` (`HOSPITAL_UPDATED` + `SUBSCRIPTION_UPDATED`). |
| **`backend/src/controllers/hospitals.controller.js`** (`updateHospital` — session limit) | When `mobileSessionLimit` is lowered and `activeMobileCount > newLimit`, immediately revoke the oldest `activeMobileCount - newLimit` mobile sessions (keeping the most recent `lastSeenAt` sessions) with `revokedReason: "SESSION_LIMIT_EXCEEDED"` and send notifications. |
| **`backend/src/controllers/hospitals.controller.js`** (`updateMyProfile`) | **Reject/ignore** all subscription fields on `PATCH /api/hospitals/me` so hospitals cannot extend their own expiry date. |
| **`backend/src/jobs/subscriptionSweep.job.js`** *(new)* | Daily cron job (registered in `backend/src/index.js` alongside `idleSweep.job.js`): finds hospitals with `isActive: true` and `subscriptionExpiresAt != null`; sends expiry warning emails at `15`, `7`, `3`, `1` day(s) remaining and on expiration (`0`), updating `lastExpiryReminderDays` so each milestone is emailed once. |
| **`backend/src/services/mail.service.js`** | Add `sendSubscriptionExpiringEmail` and `sendSubscriptionExpiredEmail` templates. |
| **`backend/src/scripts/backfill-subscriptions.js`** *(new)* | One-time idempotent script to set `subscriptionExpiresAt = createdAt + 1 year` (or `now + 1 year`) for existing hospitals that currently have `subscriptionExpiresAt: null`. |

---

### 4.3 Web Frontend Changes

| File | Change |
| :--- | :--- |
| **`frontend/src/types/auth.ts`** | Add `subscriptionType?: "trial" \| "subscription"`, `subscriptionExpiresAt?: string \| null`, `gracePeriodEndsAt?: string \| null`, `subscriptionStatus?: "active" \| "trialing" \| "grace_period" \| "expired"`, `daysRemaining?: number \| null` to `Hospital`. |
| **`frontend/src/pages/HospitalRegistration.tsx`** | Add **Access Type** selector (`1-Year Subscription` default vs. `Trial (15 / 30 days)`) and auto-computed **Expiry Date** preview (editable by super-admin). Append `subscriptionType` and `subscriptionExpiresAt` to `FormData`. |
| **`frontend/src/pages/HospitalsList.tsx`** | Display **Subscription / Expiry** column with color-coded badges (`Trial`, `Active`, `Expiring in Xd`, `Expired`). In the edit modal, add quick-extend buttons (`+15 Days`, `+1 Month`, `+1 Year`), a date picker for `subscriptionExpiresAt`, optional `gracePeriodEndsAt`, and `subscriptionNotes`. |
| **Global Banner & Read-Only Gating** (`frontend/src/components/...`, `PatientDetails.tsx`, `PatientsList.tsx`) | When `hospital.subscriptionStatus === "grace_period"` or `"expired"`, render a persistent top banner showing the expiry date. When `"expired"`, intercept/disable **Add Patient**, **Upload**, and **Download PDF / ZIP** buttons with a clear *"Subscription expired — contact administrator to renew"* modal. Handle `403` `errorCode: "SUBSCRIPTION_EXPIRED"` gracefully in the API client. |

---

### 4.4 Android App Changes

| Area | Change |
| :--- | :--- |
| **`android-app/.../data/models/Hospital.kt`** | Add `subscriptionType`, `subscriptionExpiresAt`, `gracePeriodEndsAt`, `subscriptionStatus`, and `daysRemaining` fields (nullable with safe defaults for backward compatibility). |
| **Global API Error Interceptor** | Detect HTTP `403` with `errorCode == "SUBSCRIPTION_EXPIRED"` (distinct from `401` `AUTH_EXPIRED` / `TOKEN_INVALID` so the app does **not** log the user out). Emit an event or show a `"Subscription Expired"` dialog. |
| **Dashboard / Patient / Folder Screens** | Show a persistent warning banner when `subscriptionStatus` is `grace_period` or `expired`. When `expired`, visually indicate disabled state on **Upload**, **Add Patient**, and **Download** buttons; clicking them shows an alert dialog: *"Your hospital subscription has expired. Please contact your administrator to renew."* |
| **Background Workers (`UploadWorker.kt`, `DownloadWorker.kt`)** | Map `403` `SUBSCRIPTION_EXPIRED` to a non-retryable terminal error (`ERROR_SUBSCRIPTION_EXPIRED`) so WorkManager stops retrying failed uploads/downloads immediately and surfaces a clear notification. |

---

## 5. Edge Cases & Mitigations

1. **Privilege Escalation (`PUT /api/hospitals/:id` & `PATCH /api/hospitals/me`):**
   - `PUT /api/hospitals/:id` uses `verifyAdminOrSelf`. All subscription fields (`subscriptionType`, `subscriptionExpiresAt`, `gracePeriodEndsAt`, `subscriptionNotes`) **must** be gated behind `if (!req.isSelf && ...)` so a hospital user cannot extend their own expiry date.
2. **Admin Account Exemption:**
   - Super-admin accounts (`role === "admin"`) must **never** be blocked by `requireActiveSubscription`, even if `subscriptionExpiresAt` is null or in the past.
3. **`multipart/form-data` Date Parsing:**
   - `registerHospital` and `updateHospital` use `multer` (`FormData`), so dates arrive as strings. Validate with `Date.parse()` / `isNaN(date.getTime())` and return `400 Bad Request` on malformed dates. Normalize expiry to end-of-day (`23:59:59.999` in the hospital/business timezone, e.g., `Asia/Kolkata`) so a hospital expiring "today" isn't cut off at midnight 00:00:00.
4. **Existing Hospitals (Zero-Downtime Rollout):**
   - Existing `Hospital` documents have `subscriptionExpiresAt: undefined`. Treat `null`/`undefined` as `active` in `resolveSubscriptionState()` during deployment, then run `backfill-subscriptions.js` to assign their 1-year due dates cleanly.
5. **Stale Client State on Android / Web:**
   - If a hospital's subscription expires *while* a user is already logged in (or is extended by the admin while they are logged in), the client's cached `Hospital` object in local storage / SharedPreferences may be stale.
   - **Mitigation:** Refresh `/api/hospitals/me` on app foreground/resume, and always enforce `requireActiveSubscription` on the backend as the source of truth.
6. **Lowering `mobileSessionLimit` Race / Token Refresh:**
   - Because `updateHospital` immediately revokes excess active mobile sessions (`isActive: false, revokedReason: "SESSION_LIMIT_EXCEEDED"`), any subsequent API call or `/refresh-token` from a revoked device is immediately rejected by `verifyAccessToken` (`session.isActive === false`).
7. **Duplicate Reminder Emails:**
   - If the server restarts or the daily sweep runs twice in one day, `lastExpiryReminderDays` prevents sending duplicate emails for the same milestone (`15`, `7`, `3`, `1`, `0`). Reset `lastExpiryReminderDays = null` whenever `subscriptionExpiresAt` is updated.

---

## 6. Verification Checklist

- [ ] **Creation Defaults:** Registering a hospital as `subscription` sets `subscriptionExpiresAt` to `createdAt + 1 year`; registering as `trial` sets it to `+15` or `+30` days.
- [ ] **Read-Only Enforcement:** An expired hospital (`subscriptionExpiresAt < now`, past `gracePeriodEndsAt`) can still `POST /api/auth/login` and `GET /api/patients`, but receives `403` (`SUBSCRIPTION_EXPIRED`) on `POST /api/patients`, file upload, and PDF/ZIP/file downloads.
- [ ] **Manual Disable vs. Expiry:** Setting `isActive: false` still blocks login and all routes completely, independent of `subscriptionExpiresAt`.
- [ ] **Security / Privilege Check:** Calling `PUT /api/hospitals/:id` or `PATCH /api/hospitals/me` as a hospital user (`req.isSelf === true`) cannot alter `subscriptionExpiresAt` or `subscriptionType`.
- [ ] **Admin Extension:** Super-admin extending `subscriptionExpiresAt` immediately restores full write/download access and logs an audit entry.
- [ ] **Lowering `mobileSessionLimit`:** Lowering limit from `5` to `2` with `4` active mobile sessions immediately revokes the `2` oldest sessions (`revokedReason: "SESSION_LIMIT_EXCEEDED"`).
- [ ] **Cron & Reminders:** `subscriptionSweep.job.js` sends each milestone email (`15, 7, 3, 1, 0`) at most once per cycle.
- [ ] **Web & Android UX:** Expired hospitals see the persistent expiry banner, and clicking Upload/Download shows the renewal prompt without crashing or logging the user out.
