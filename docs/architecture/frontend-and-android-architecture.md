# MyMediVault — Frontend & Android Architecture

> [!NOTE]
> Client-side architecture for both the **React Web Console** (routes and `MainLayout` hierarchy) and the **Android Kotlin App** (package layout, navigation graph, MVVM request flow, Room schema, WorkManager background workers, foreground heartbeat, and FCM dispatch). Part of [Architecture Index](./README.md).
>
> **Related Architecture Notes:** [System Architecture & Stack](./system-architecture-and-stack.md) · [Data Model & Database Schema](./data-model-and-database-schema.md) · [Auth, Sessions & Security](./auth-sessions-and-security.md) · [File Pipeline & Compression Sidecar](./file-pipeline-and-compression-sidecar.md)

---

## Part A — React Web Frontend

### 1. Frontend Route Tree (24 Routes)

```mermaid
flowchart TB
  Root["BrowserRouter"]
  Root --> Public["Public routes (no guard, no MainLayout)"]
  Root --> Outside["Standalone auth flows (no guard, no MainLayout)"]
  Root --> AdminOnly["AdminRoute (no MainLayout)"]
  Root --> Shell["ProtectedRoute → MainLayout"]
  Root --> CatchAll["* → NotFound"]

  Public --> P1["/ LandingPage"]
  Public --> P2["/terms Terms"]
  Public --> P3["/privacy Privacy"]
  Public --> P4["/components-preview ComponentsPreview"]
  Public --> P5["/spinners-preview LoadingSpinners"]

  Outside --> O1["/login Login"]
  Outside --> O2["/verify-auth-code VerifyAuthCode"]
  Outside --> O3["/change-password ChangePassword"]
  Outside --> O4["/forgot-password ForgotPassword"]

  AdminOnly --> A1["/register HospitalRegistration"]

  Shell --> S1["/dashboard Dashboard"]
  Shell --> S2["/profile Profile"]
  Shell --> S3["/password Password"]
  Shell --> S4["/sessions Sessions"]
  Shell --> S5["/notifications NotificationSettings"]
  Shell --> S6["/security → Navigate /sessions"]
  Shell --> S7["/patients/:id PatientDetails"]
  Shell --> S8["/patients/:id/folders/:name FolderView"]
  Shell --> S9["Nested AdminRoute"]
  S9 --> S9a["/hospitals HospitalsList"]
  S9 --> S9b["/activity ActivityLog"]
```

### 2. `MainLayout` Component Hierarchy

```mermaid
flowchart TB
  Body["document.body"]
  App["App.tsx"] --> EB["ErrorBoundary"]
  EB --> NS["NetworkStatusProvider"]
  NS --> Auth["AuthProvider"]
  Auth --> Router["BrowserRouter"]
  Router --> ML["MainLayout (protected)"]
  ML --> NB["Navbar fixed z-50"]
  NB --> LC["LeftCluster: Logo + MyMediVault wordmark → /dashboard"]
  NB --> CN["CenterNav: Dashboard (always), Hospitals (admin-gated)"]
  NB --> RC["RightCluster"]
  RC --> Chip["HospitalChip + online dot → HospitalProfileModal"]
  RC --> Gear["settings gear → Menu (Account / Security / Sign out)"]
  RC --> Av["Avatar → HospitalProfileModal"]
  ML --> NSB["NetworkStatusBanner"]
  ML --> InnerEB["ErrorBoundary key=pathname"]
  InnerEB --> Main["Outlet / Page"]
  Main -.portal z-100.-> Body
  NB -.logout modal portal.-> Body
```

---

## Part B — Android Kotlin App

### 3. Android Module & Package Layout

Single Gradle module (`:app`) using MVVM + UseCase + Repository + Room + Retrofit + WorkManager.

```mermaid
flowchart LR
  subgraph Apps["com.hospital.management"]
    App["HospitalApplication"]
  end
  subgraph UI["ui.*"]
    Splash["splash.SplashActivity"]
    Auth["auth.* (8 activities)"]
    Dash["dashboard.DashboardActivity"]
    Folders["folders.* (4 activities)"]
    Admission["admission.AdmissionActivity"]
    Scanner["scanner.ScannerActivity"]
    Upload["upload.UploadActivity"]
    Profile["profile.* (4 activities)"]
    Base["base.BaseActivity"]
    Components["components.*"]
  end
  subgraph VM["presentation.viewmodel"]
    AuthVM["AuthViewModel"]
    PatVM["PatientViewModel"]
    ProfVM["ProfileViewModel"]
    Factory["ViewModelFactory"]
  end
  subgraph Domain["domain.usecase"]
    AuthUC["AuthUseCases"]
    PatUC["PatientUseCases"]
  end
  subgraph DataRepo["data.repository"]
    AuthRepo["AuthRepository"]
    PatRepo["PatientRepository"]
    ProfRepo["ProfileRepository"]
    DocRepo["DocumentRepository"]
  end
  subgraph DataApi["data.api"]
    ApiSvc["ApiService (Retrofit)"]
    AuthInt["AuthInterceptor"]
    Client["RetrofitClient"]
  end
  subgraph DataLocal["data.local"]
    DB["AppDatabase + DAOs"]
    TM["TokenManager (EncryptedSharedPreferences)"]
  end
  subgraph Workers["worker"]
    Sync["SyncDocumentsWorker"]
    UpW["UploadWorker"]
    DW["DownloadWorker"]
    Logout["OfflineLogoutWorker"]
    FcmW["FcmTokenWorker"]
  end
  subgraph Utils["utils"]
    SM["SessionManager"]
    NM["NetworkMonitor"]
    Bio["BiometricHelper"]
    PdfU["PdfUtils"]
  end

  App --> UI
  App --> DataLocal
  App --> DataApi
  App --> Workers
  App --> Utils
  UI --> VM
  UI --> Utils
  VM --> Factory
  VM --> Domain
  Domain --> DataRepo
  DataRepo --> DataApi
  DataRepo --> DataLocal
  Client --> AuthInt
  AuthInt --> TM
  Workers --> DataApi
  Workers --> DataLocal
```

### 4. Android Navigation Graph

```mermaid
flowchart TB
  Launcher(["LAUNCHER: SplashActivity"]) --> Splash["SplashActivity"]
  subgraph Public["Public / Auth flows"]
    Login["LoginActivity"]
    Auth2FA["AuthCodeVerificationActivity"]
    ChgPw["ChangePasswordActivity"]
    Reg["RegisterActivity"]
    RegOtp["RegisterOtpActivity"]
    Forgot["ForgotPasswordActivity"]
    ForgotOtp["ForgotPasswordOtpActivity"]
    ForgotReset["ForgotPasswordResetActivity"]
  end
  subgraph Protected["Authenticated (BaseActivity)"]
    Dash["DashboardActivity"]
    Admission["AdmissionActivity"]
    FolderView["FolderViewActivity"]
    FolderDet["FolderDetailsActivity"]
    Scanner["ScannerActivity (ML Kit)"]
    Upload["UploadActivity"]
    FileViewer["FileViewerActivity"]
    Profile["ProfileActivity"]
    Sessions["SessionsActivity"]
    ChgPwSet["ChangePasswordSettingsActivity"]
    Notifs["NotificationsActivity"]
  end

  Splash -->|valid token| Dash
  Splash -->|no token / stale / revoked| Login
  Login -->|forgot?| Forgot
  Login -->|register| Reg
  Login -->|requireAuthCode| Auth2FA
  Login -->|requirePasswordChange| ChgPw
  Login -->|biometric path| Dash
  Auth2FA -->|success| Dash
  ChgPw -->|success| Dash
  Reg --> RegOtp -->|success| Login
  Forgot --> ForgotOtp --> ForgotReset --> Login

  Dash -->|FAB New Admission| Admission -.success.-> Dash
  Dash -->|patient tap| FolderView --> FolderDet
  Dash -->|overflow| Profile
  Dash -->|overflow| ChgPwSet
  Dash -->|overflow| Sessions
  Dash -->|overflow| Notifs
  FolderDet -->|add scanned doc| Scanner --> Upload -->|success| FolderDet
  FolderDet -->|file tap| FileViewer
  FCM[["FCM push: NEW_LOGIN / PASSWORD_CHANGED"]] -.deep link.-> Sessions
```

### 5. Android MVVM Request Lifecycle

```mermaid
flowchart LR
  U["User taps Login"] --> Act["LoginActivity"]
  Act -->|pre-flight| Pre["POST /auth/session/check-conflict"]
  Pre -->|200 no conflict| VM["AuthViewModel.login()"]
  VM --> UC["LoginUseCase"]
  UC --> Repo["AuthRepository"]
  Repo --> Retro["Retrofit → OkHttp"]
  Retro --> OK["AuthInterceptor (X-Client-Type + X-Hospital-Id)"]
  OK -->|HTTPS POST| Backend[("/api/auth/login")]
  Backend -->|LoginResponse| VM
  VM -->|StateFlow| Act
  Act --> Next{"RequireAuthCode / RequirePasswordChange / LoggedIn"}
```

### 6. Android Auth State Machine

```mermaid
stateDiagram-v2
  [*] --> LoggedOut
  LoggedOut --> Loading : LoginActivity.login()
  Loading --> RequireAuthCode : requireAuthCode=true
  Loading --> RequirePasswordChange : requirePasswordChange=true
  Loading --> LoggedIn : biometric verify
  Loading --> ErrorState : 401 / network
  RequireAuthCode --> Loading : verify-auth-code POST
  RequirePasswordChange --> Loading : change-password POST
  LoggedIn --> LoggedIn : /auth/refresh-token (AuthInterceptor)
  LoggedIn --> AuthCodeStale : 401 AUTH_CODE_REQUIRED
  AuthCodeStale --> LoggedIn : /auth/session/reverify-auth-code
  LoggedIn --> SessionConflict : 401 SESSION_CONFLICT
  LoggedIn --> AccountDisabled : 401 ACCOUNT_DISABLED
  LoggedIn --> ClientInactivityExpired : 7d inactivity (SessionManager)
  SessionConflict --> LoggedOut : BaseActivity Toast + logoutUser
  AccountDisabled --> LoggedOut : same
  ClientInactivityExpired --> LoggedOut : same
  LoggedIn --> LoggedOut : user logout
```

### 7. Android Room Entity Relationships

```mermaid
erDiagram
  CACHED_PATIENTS ||--o{ CACHED_FILE_ITEMS : "(patientId) N:M via folderName"
  OFFLINE_DOCUMENTS }o--|| CACHED_PATIENTS : "patientId (logical FK)"
  DOWNLOAD_CACHE ||--|| REMOTE_URL : "hash(url+lastModified)"

  CACHED_PATIENTS {
    string id PK "Mongo _id"
    string patientId "SH-000001"
    string patientName
    string remarks
    string hospitalId
    string createdAt
    int folderCount
    string foldersJson
    long cachedAt
  }
  CACHED_FILE_ITEMS {
    string fileId PK "composite PK"
    string patientId PK "composite PK"
    string folderName PK "composite PK"
    string fileName
    string fileUrl
    string thumbnailUrl
    string mimeType
    long size
    string uploadedAt
    long cachedAt
  }
  OFFLINE_DOCUMENTS {
    long id PK "auto-increment"
    string patientId
    string folderName
    string fileUri
    long timestamp
    enum status "PENDING|UPLOADING|FAILED|COMPLETED"
    string errorMessage
    int retryCount
    string idempotencyKey
    int uploadProfileUsed
    string ownerHospitalId "cross-account guard"
  }
  DOWNLOAD_CACHE {
    string contentHash PK "SHA256(url+lastModified)"
    string downloadUrl
    string localPath
    string fileName
    long sizeBytes
    long lastAccessedAt
    long createdAt
    string lastModifiedHeader
    bool isStale
  }
```

### 8. Background Work Map, Foreground Heartbeat & FCM Dispatch

```mermaid
flowchart LR
  subgraph Triggers
    AppFG["App foreground"]
    Net["Network available"]
    SyncBtn["Manual sync button"]
    UploadOnline["Online upload tap"]
    LogoutOffline["Offline logout"]
    FileDL["Download tap / Retry"]
    FcmNewToken["FCM onNewToken"]
  end
  subgraph Workers["WorkManager"]
    SW[["SyncDocumentsWorker (KEEP, foreground)"]]
    UW[["UploadWorker (foreground + byte progress)"]]
    DW[["DownloadWorker (REPLACE, DATA_SYNC)"]]
    OLW[["OfflineLogoutWorker (KEEP, bare OkHttp)"]]
    FcmW[["FcmTokenWorker (one-shot)"]]
  end
  AppFG --> SW
  Net --> SW
  SyncBtn --> SW
  UploadOnline --> UW
  FileDL --> DW
  LogoutOffline --> OLW
  FcmNewToken --> FcmW
```

#### Foreground Heartbeat (60s) & 6-Step Logout Guard

```mermaid
sequenceDiagram
  participant App as HospitalApplication
  participant API as Backend /session/validate
  participant U as User
  participant SM as SessionManager
  participant WM as WorkManager
  participant DAO as DocumentDao
  participant TM as TokenManager
  participant OLW as OfflineLogoutWorker

  Note over App: while foreground (activityReferences > 0)
  loop every 60 s
    App->>API: GET /auth/session/validate
    API-->>App: 200 OK → continue
  end
  API-->>App: 401
  App->>App: broadcast ACTION_SESSION_REVOKED

  U->>SM: Logout
  SM->>SM: snapshot refreshToken + hospitalId
  SM->>WM: cancel auto_sync_documents + TAG_DOWNLOAD
  SM->>DAO: deleteAllForHospital(hospitalIdSnapshot)
  SM->>API: POST /auth/logout
  alt offline / 5xx
    SM->>OLW: enqueue(refreshTokenSnapshot)
  end
  SM->>TM: clearAll & RetrofitClient.reset
  SM-->>U: LoginActivity (CLEAR_TASK)
```

#### FCM Push Dispatch

```mermaid
flowchart TD
  Push[["FCM push — data.type"]] --> Type{"type"}
  Type -->|NEW_LOGIN| NL["Notification → Sessions"]
  Type -->|PASSWORD_CHANGED| PC["Notification → Sessions"]
  Type -->|SESSION_REVOKED| SR["showNotification + handleSessionRevoked"]
  Type -->|else| Gen["Generic notification → Launcher"]

  SR --> HV{"hasValidToken?"}
  HV -->|no| Ign1["ignore"]
  HV -->|yes| Val["GET /auth/session/validate"]
  Val -->|200| Ign2["Ignore — push was for another device"]
  Val -->|!200| Wait["AuthInterceptor catches 401 → broadcast revoke"]
```
