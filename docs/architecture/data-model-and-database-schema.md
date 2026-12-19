# MyMediVault — Data Model & Database Schema

> [!NOTE]
> MongoDB entity-relationship schema (`hospital-management` database + sidecar cache), atomic Patient ID generation, and nightly 90-day auto-delete cron flow. Part of [Architecture Index](./README.md).
>
> **Related Architecture Notes:** [System Architecture & Stack](./system-architecture-and-stack.md) · [Auth, Sessions & Security](./auth-sessions-and-security.md) · [File Pipeline & Compression Sidecar](./file-pipeline-and-compression-sidecar.md) · [Frontend & Android Architecture](./frontend-and-android-architecture.md)

---

## 1. MongoDB ER Diagram

Five primary collections in `hospital-management` plus `merged_pdf_cache` and `compression_audits` shared with the Python sidecar. Most relationships use `hospitalId` as a logical FK; `folders[]`, `files[]`, `biometricKeys[]`, and `location` are embedded documents.

```mermaid
erDiagram
  HOSPITAL ||--o{ PATIENT : "1:N via hospitalId"
  HOSPITAL ||--o{ SESSION : "1:N via hospitalId"
  HOSPITAL ||--o{ AUDITLOG : "1:N via userId (optional)"
  HOSPITAL ||--o{ BIOMETRIC_KEY : "1:N embedded"
  PATIENT ||--o{ FOLDER : "1:N embedded"
  FOLDER ||--o{ FILE : "1:N embedded"
  SESSION ||--|| LOCATION : "1:1 embedded (geoip)"

  HOSPITAL {
    ObjectId _id PK
    string hospitalName "required, >=3 chars"
    string email UK "unique lowercase"
    string phone UK "unique E.164"
    string authCode UK "immutable 6-digit"
    string passwordHash "bcrypt(10)"
    enum role "admin | hospital"
    bool isActive "default true"
    int failedLoginAttempts "default 0"
    Date lockUntil "optional"
    string logoUrl
    bool mustChangePassword "default false"
    int patientIdCounter "default 0; atomic $inc"
    object fcmToken "token + updatedAt"
    array biometricKeys "embedded"
    object notificationPrefs "nested"
    Date createdAt
    Date updatedAt
  }
  PATIENT {
    ObjectId _id PK
    ObjectId hospitalId FK
    string patientId "SH-000001 etc; unique per hospital"
    string patientName
    string remarks "max 500"
    array folders "embedded default 11"
    Date createdAt "indexed for auto-delete"
    Date updatedAt
  }
  FOLDER {
    string name
    array files "embedded"
    Date createdAt
  }
  FILE {
    string fileName
    string fileUrl "Cloudinary / Spaces URL"
    int size
    string mimeType
    string cloudinaryPublicId "stripped from JSON"
    string thumbnailUrl "images only 120x120"
    enum resourceType "image | raw | video | auto"
    enum accessMode "public | signed"
    Date uploadedAt
  }
  SESSION {
    ObjectId _id PK
    ObjectId hospitalId FK
    string refreshToken UK
    string deviceId "SHA256 of UA"
    string ipAddress
    string userAgent
    Date expiresAt "TTL index"
    bool isActive "default true"
    bool isMobile "default false"
    enum platform "web | android | ios"
    Date lastSeenAt
    string lastSeenIp
    string revokedReason "SESSION_CONFLICT | ADMIN_REVOKE | SUSPICIOUS_ACTIVITY | SESSION_LIMIT_EXCEEDED | IDLE_TIMEOUT | REFRESH_TOKEN_REUSE | ACCOUNT_DISABLED | ACCOUNT_DELETED"
    Date lastAccessedAt
    Date authCodeVerifiedAt "mobile 7-day check"
  }
  LOCATION {
    string city
    string region
    string country
    string countryCode
    bool isPrivate
    string displayName
  }
  AUDITLOG {
    ObjectId _id PK
    ObjectId userId FK "nullable"
    string action "enum 40+"
    enum status "SUCCESS | FAILURE"
    string ipAddress
    string userAgent
    mixed details
    object metadata
    Date createdAt
  }
  APPVERSION {
    ObjectId _id PK
    enum platform "android | ios"
    string minVersion
    string latestVersion
    bool forceUpdate "default false"
    string updateUrl
    string releaseNotes
  }
  MERGED_PDF_CACHE {
    string content_hash PK "SHA256 of sources+target"
    int size_bytes
    int tier_used "-1 cache | 0..4"
    enum request_type "folder | patient"
    Date created_at
    Date updated_at
  }
```

> [!NOTE] Recent Schema Additions
> `hospitals` also tracks subscription status, plan transitions, and expiry dates (with UI banners across web and Android) as well as password reuse history.

---

## 2. Patient ID Generation

Atomic `$inc` via `Hospital.findByIdAndUpdate` guarantees serialization under concurrent admissions. Initials are derived from `hospital.getInitials()`.

```mermaid
flowchart TD
  Call["POST /api/patients { patientName, remarks? }"] --> HospAtomic["Hospital.findByIdAndUpdate(hospitalId, $inc: patientIdCounter 1, new: true)"]
  HospAtomic --> H[("hospital with new counter")]
  H --> Init["hospital.getInitials()"]
  Init --> Multi{"name has space?"}
  Multi -->|yes| TwoW["first-letter-of-first-two-words → e.g. SH"]
  Multi -->|no| OneW["first-two-letters-uppercase → e.g. AP"]
  TwoW --> Fmt
  OneW --> Fmt["sprintf(INITIALS-%06d, counter) → SH-000001"]
  Fmt --> Ins["Patient.create(hospitalId, patientId, default folders)"]
  Ins --> OK["201 { patient }"]
  Ins -.compound unique index collision.-> Retry["retry or surface 409"]
```

---

## 3. Nightly Auto-Delete Cron Flow

Runs at `00:00 UTC` via `node-cron`. Hard-deletes `patients` older than 90 days and cascades deletion to Cloudinary/storage (no soft-delete).

```mermaid
flowchart TD
  Cron["node-cron schedule '0 0 * * *' (UTC)"] --> Q["Patient.find({ createdAt < now - 90d })"]
  Q --> For["for each patient"]
  For --> Files["for each folder.files"]
  Files --> Del["deleteFile(cloudinaryPublicId) ← Storage SDK"]
  Del --> Rm["Patient.deleteOne(_id)"]
  Rm --> Tally["increment counters"]
  Tally -->|more| For
  Tally -->|done| OK["AuditLog.create(action=AUTO_DELETE, status=SUCCESS, { deletedPatients, deletedFiles })"]
  Q -->|throws| Err["AuditLog.create(action=AUTO_DELETE, status=FAILURE, { error })"]
```
