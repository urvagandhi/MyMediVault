# MyMediVault — File Pipeline & Compression Sidecar

> [!NOTE]
> End-to-end file upload (online + offline Room/WorkManager queue), Python FastAPI compression sidecar tier ladder & SHA256 cache, patient/folder download orchestration, Android `DownloadWorker`, and notification dispatch. Part of [Architecture Index](./README.md).
>
> **Related Architecture Notes:** [System Architecture & Stack](./system-architecture-and-stack.md) · [Data Model & Database Schema](./data-model-and-database-schema.md) · [Auth, Sessions & Security](./auth-sessions-and-security.md) · [Frontend & Android Architecture](./frontend-and-android-architecture.md)

---

## 1. Backend File Upload Pipeline

Multer streams multipart uploads into Cloudinary (`MyMediVault/h_{hospitalId}/p_{patientMongoId}/{folder_slug}/{date}_{hash}`), guarded by Redis `uploadIdempotencyGuard`.

```mermaid
sequenceDiagram
  participant M as Android app
  participant API as Backend
  participant IG as uploadIdempotencyGuard
  participant MU as multer-storage-cloudinary
  participant CL as Cloudinary / Spaces
  participant PT as Patient model
  participant A as AuditLog

  M->>API: POST /patients/:id/files/:folder<br/>multipart + Idempotency-Key
  API->>IG: verify key not seen (Redis)
  IG-->>API: ok OR replay → 200 cached response
  API->>MU: parse body
  MU->>CL: upload stream
  CL-->>MU: fileUrl + publicId + thumbnailUrl
  MU-->>API: req.file
  API->>PT: findOneAndUpdate { _id, hospitalId } $push folders.$.files
  PT-->>API: updated patient
  API->>A: FILE_UPLOADED (fire-and-forget)
  API-->>M: { file }
```

---

## 2. Android Online vs. Offline Upload Pipeline

Direct online uploads run via `UploadWorker` (with foreground notifications + `ProgressRequestBody`), while offline captures persist to Room (`OfflineDocument` with `ownerHospitalId` + stable `Idempotency-Key`) and drain via `SyncDocumentsWorker` (foreground service, no retry cap).

```mermaid
sequenceDiagram
  participant U as User
  participant UP as UploadActivity
  participant PU as PdfUtils
  participant DR as DocumentRepository
  participant DAO as DocumentDao (Room)
  participant WM as WorkManager
  participant SW as SyncDocumentsWorker
  participant TM as TokenManager
  participant API as Backend /files/:folder

  U->>UP: tap Upload
  UP->>PU: buildPdf(scannedPages, greyscale?)
  PU-->>UP: PdfResult(file, profileUsed)
  alt file.size > 20 MB
    UP->>U: error "too large"
  else online
    UP->>DR: uploadDocument(file, idempotencyKey)
    DR->>API: POST /files/:folder (multipart + Idempotency-Key + X-Upload-Profile)
    API-->>DR: 200 | retryable | non-retryable
    DR-->>UP: UploadAttempt
  else offline
    UP->>DR: saveOffline(uri, ownerHospitalId, idempotencyKey)
    DR->>DAO: insert(OfflineDocument)
    UP->>WM: enqueueUniqueWork("auto_sync_documents", KEEP)
  end

  Note over WM,SW: Later — network regained / app foreground
  WM->>SW: doWork()
  SW->>TM: hasValidToken? getHospitalId?
  alt no auth
    SW->>DAO: deleteAllNotOwnedBy("__none__") (orphan GC)
    SW-->>WM: Result.success()
  end
  SW->>DAO: deleteAllNotOwnedBy(currentHospitalId) (cross-account GC)
  SW->>DAO: resetStuckUploading
  SW->>DAO: getPendingDocuments
  loop for each pending
    SW->>DR: uploadDocument(file, idempotencyKey)
    DR->>API: POST /files/:folder
    alt success
      SW->>DAO: delete row + delete local file
    else retryable
      SW->>DAO: update(status=FAILED, retryCount+1)
    end
  end
  SW-->>WM: Result.success / retry
```

---

## 3. Compression Sidecar Pipeline

FastAPI service (`compression-service/`) handles SHA256 cache short-circuiting first, then classifies digital vs. scanned PDFs and runs the Tier 0–4 ladder inside a `300s` hard timeout. Exposes Prometheus `/metrics`.

```mermaid
flowchart TD
  In["POST /api/folder-download or /api/patient-download<br/>X-Internal-Secret"] --> Auth{"HMAC secret valid?"}
  Auth -->|no| Reject["401 auth_rejected"]
  Auth -->|yes| Hash["compute content_hash = SHA256(sorted public_ids + uploaded_at + target_mb)"]
  Hash --> CacheHead["HEAD merged_pdf_cache URL on Cloudinary"]
  CacheHead -->|200| Meta["get_meta(content_hash) from Mongo"]
  Meta -->|found| Audit1["audit cache_hit=true"] --> Out1["200 merged_url + tier_used"]
  Meta -->|missing| CloudinaryFB["Cloudinary Admin API fallback (tier_used=-1)"] --> Audit1
  CacheHead -->|404| Pipe["pipeline (asyncio.wait_for timeout=300s)"]
  Pipe --> Fetch["fetch source PDFs (60s each, semaphore=10)"]
  Fetch -->|HTTPError| Err502["502 source_fetch_failed"]
  Fetch --> Classify["classify: DIGITAL if 80% pages have ≥200 text chars else SCANNED"]
  Classify --> Cover["optional fpdf2 cover page"]
  Cover --> Merge["pikepdf merge"]
  Merge --> Branch{"digital?"}
  Branch -->|yes| T0["Tier 0 pikepdf: compress_streams"]
  T0 --> Upload
  Branch -->|no| Ladder["Tier 1→2→3→4 (Ghostscript RGB/Gray + ICC sanitization, A4)"]
  Ladder -->|fits| Upload["cloudinary.uploader.upload"]
  Ladder -->|all exceed target| Err413["413 size_floor_breached"]
  Pipe -->|elapsed > 300s| Err504["504 processing_timeout"]
  Upload --> Meta2["upsert merged_pdf_cache"]
  Meta2 --> Audit2["audit cache_hit=false"]
  Audit2 --> Out2["200 merged_url + tier_used"]
```

---

## 4. Patient & Folder Download Orchestration

Node's `patient.controller.js` branches between ZIP vs. PDF, merged vs. per-folder, and sidecar vs. local fallback. ZIP exports enforce a `10 MB` soft gate and `100 MB` hard gate.

```mermaid
flowchart TD
  Req["GET /download/zip/size-check OR POST /download/zip|pdf"] --> Auth["verifyAccessToken + verifyHospitalActive + patientLimiter"]
  Auth --> Branch{"which"}
  Branch -->|zip/size-check| SZ["sum folder.files.size"]
  SZ -->|"> 100 MB hard"| ZipBlock["413 ZIP_TOO_LARGE"]
  SZ -->|"<= 100 MB"| SZOut["200 { totalSize, folders }"]
  Branch -->|POST zip| ZipGate{"size gate"}
  ZipGate -->|ok| Archive["archiver .zip stream"]
  Archive --> ZipOut["200 application/zip"]
  Branch -->|POST pdf mode=merged| Sidecar{"USE_COMPRESSION_SERVICE?"}
  Sidecar -->|yes| Proxy["POST /api/patient-download to sidecar (X-Internal-Secret)"]
  Proxy -->|200| Stream["302 redirect OR proxy stream merged_url"]
  Proxy -->|502/504/413| Fallback["local pdf-lib merge"]
  Sidecar -->|no| Fallback
  Fallback --> PDFOut["200 application/pdf"]
  Branch -->|POST pdf mode=per-folder| PerF["for each folder: build PDF"] --> ZipPerF["archiver wrap PDFs"]
  ZipPerF --> ZipOut
```

---

## 5. Android Download Pipeline (`DownloadWorker`)

All bulk downloads (folder PDF/ZIP and patient PDF/ZIP) route through `DownloadWorker` (foreground `CoroutineWorker`), supporting `RandomAccessFile` byte-range resume, `pollUntilReady()` status polling, and a `500 MB` LRU cache.

```mermaid
flowchart TD
  Req["FolderDetailsActivity / FolderViewActivity download"] --> Enq["WorkManager.enqueueUniqueWork(download_<url-hash>, REPLACE)"]
  Enq --> FG["doWork() → setForeground(PREPARING notification) within 10s"]
  FG --> Poll{"KEY_STATUS_URL supplied?"}
  Poll -->|yes: server-side merge| PollLoop["pollUntilReady every 3.5s (max 10 min)"]
  Poll -->|no: direct download| HEAD
  PollLoop --> HEAD["HEAD request — Last-Modified + Accept-Ranges"]
  HEAD --> Hash["contentHash = SHA256(url | lastModified)"]
  Hash --> Cache{"cached & !isStale?"}
  Cache -->|hit| Touch["touchAccess(hash) → finalizeReady"]
  Cache -->|miss| GET["GET with Range header if resume possible"]
  GET -->|206 partial| Resume["seek RAF + write"]
  GET -->|200 full| Restart["start from byte 0"]
  GET -->|401/403| AuthFail["fail ERROR_AUTH_EXPIRED"]
  GET -->|4xx| ClientErr["fail ERROR_SERVER"]
  GET -->|5xx / network| Retry["maybeRetry → Result.retry w/ exp backoff"]
  Resume --> Write["stream to tmp + emit progress"]
  Restart --> Write
  Write --> Rename["rename tmp → final + cacheDao.upsert"]
  Rename --> Evict{"totalBytes > 500 MB?"}
  Evict -->|yes| LRU["delete oldest accessed > 60s ago"]
  Evict -->|no| MediaStore["saveToMediaStore(Downloads/HospitalRecords/...)"]
  LRU --> MediaStore
  MediaStore --> Ready["finalizeReady → notification (ACTION_VIEW)"]
  Touch --> Ready
```

---

## 6. Notification Dispatch Decision Tree

```mermaid
flowchart TD
  Evt["Event: NEW_LOGIN | PASSWORD_CHANGED | SESSION_REVOKED | ACCOUNT_LOCKED | ACCOUNT_DISABLED"] --> Load["load Hospital + notificationPrefs"]
  Load --> Email{"email gating"}
  Email -->|NEW_LOGIN & newLoginAlert| E1
  Email -->|SECURITY & securityAlerts| E1
  Email -->|always-on: locked/disabled/OTP| E1
  E1{"NODE_ENV prod?"} -->|yes| Brevo["Brevo REST with retry x2"]
  E1 -->|no| Mailtrap["Mailtrap SMTP"]
  Load --> Push{"push gating"}
  Push -->|fcmToken.token present| Pg{"pref match?"}
  Pg -->|yes| FCM["firebase-admin send"]
  Pg -->|no| Skip
  Push -->|no token| Skip["no push"]
```
