# MyMediVault — System Architecture & Stack

> [!NOTE]
> End-to-end system context, backend layered request lifecycle, controller-to-service dependency graph, repository layout, and frontend architectural rules. Part of [Architecture Index](./README.md).
>
> **Related Architecture Notes:** [Data Model & Database Schema](./data-model-and-database-schema.md) · [Auth, Sessions & Security](./auth-sessions-and-security.md) · [File Pipeline & Compression Sidecar](./file-pipeline-and-compression-sidecar.md) · [Frontend & Android Architecture](./frontend-and-android-architecture.md)

---

## 1. System Context & Trust Boundaries

In production, MongoDB 7 and Redis run natively on the Rocky Linux 9 host (`host.docker.internal`), while the Python sidecar shares Mongo read/write for `merged_pdf_cache` and `compression_audits`. In development, connections can point to MongoDB Atlas and Upstash Redis.

```mermaid
flowchart LR
  Web["React Web (Vite + Tailwind)"]
  Mobile["Android App (Kotlin + Room)"]
  Backend["Node.js Backend<br/>Express + Mongoose"]
  Sidecar["Python Sidecar<br/>FastAPI + GhostScript"]
  Mongo[("MongoDB 7<br/>hospital-management DB")]
  Redis[("Redis<br/>native TCP prod · Upstash dev")]
  Cloud["Cloudinary / DO Spaces<br/>file storage + signed URLs"]
  Brevo["Brevo REST<br/>prod email"]
  Mailtrap["Mailtrap SMTP<br/>dev email"]
  FCM["Firebase FCM<br/>push notifications"]
  GeoIP["ipinfo.io → ip-api.com<br/>24h cached GeoIP chain"]

  Web -- "HTTPS JSON<br/>(httpOnly refresh cookie)" --> Backend
  Mobile -- "HTTPS JSON + multipart<br/>Bearer access token" --> Backend
  Backend -- "Mongoose driver" --> Mongo
  Backend -- "native TCP / Upstash REST" --> Redis
  Backend -- "SDK upload/delete" --> Cloud
  Backend -- "REST API" --> Brevo
  Backend -- "SMTP dev only" --> Mailtrap
  Backend -- "firebase-admin SDK" --> FCM
  Backend -- "fetch (24h cache)" --> GeoIP
  Backend -- "POST X-Internal-Secret" --> Sidecar
  Sidecar -- "Motor async driver" --> Mongo
  Sidecar -- "SDK upload" --> Cloud
  Web -- "signed URL / iframe preview" --> Cloud
  Mobile -- "download/upload" --> Cloud
```

---

## 2. Backend Layered Architecture

Canonical request lifecycle from Express router through rate limiting, validation, controller, service, model, and fire-and-forget audit logging (example: `POST /api/auth/login`).

```mermaid
flowchart LR
  Req["HTTP POST /api/auth/login"] --> Route["auth.routes.js"]
  Route -->|authLimiter| MW1["rateLimiter.js"]
  MW1 -->|validateRequest| MW2["express-validator chain"]
  MW2 --> Ctrl["auth.controller.js :: login"]
  Ctrl -->|findOne email/phone| Model1[("Hospital model")]
  Ctrl -->|matchPassword| Util1["bcryptjs"]
  Ctrl -->|generateTempToken| Svc1["token.service.js"]
  Svc1 --> Util2["jwt.js (HS256)"]
  Ctrl -->|logAudit fire-and-forget| Model2[("AuditLog")]
  Ctrl -->|optional send| Svc2["push.service.js"]
  Ctrl --> Resp["200 tempToken OR 423 locked"]
```

---

## 3. Backend Service Dependency Graph

Services imported by 3+ controllers represent the core bus-factor hotspots (`mail.service`, `storage.service`, `push.service`).

```mermaid
flowchart LR
  auth["auth.controller"] --> token["token.service"]
  auth --> mail["mail.service"]
  auth --> push["push.service"]
  auth --> redis["redis.service"]
  auth --> storage["storage.service"]
  auth --> geoip["geoip.service"]
  patient["patient.controller"] --> patientSvc["patient.service"]
  patient --> storage
  patient --> compression["compression.service"]
  patient --> zip["zip.service"]
  patient --> pdf["pdf.service"]
  hospital["hospitals.controller"] --> mail
  hospital --> redis
  hospital --> storage
  export["export.controller"] --> pdf
  export --> zip
  export --> compression
  admin["admin.controller"] --> storage
  notifications["notifications.controller"] --> push
  subgraph hot["High-fanin services"]
    mail
    storage
    push
  end
```

---

## 4. Repository Layout & API Surface

| Path | Role |
| :--- | :--- |
| `backend/` | Primary Node.js 20 + Express REST API (**64 endpoints** under `/api`) |
| `frontend/` | React 18 + TypeScript + Vite + Tailwind web console (**24 routes**) |
| `android-app/` | Native Kotlin app (Room offline cache + WorkManager foreground workers) |
| `compression-service/` | Python 3.12 + FastAPI PDF merge & compression sidecar |
| `docs/audit/` | Full codebase audit reports and 30 architecture diagrams (`03-architecture-diagrams.md`) |
| `docs/todo/` | Feature specs and implementation plans |
| `scripts/` | Operator utilities (`logs.sh`, `set_do_spaces_cors.js`) |
| `docker-compose.yml` | Production & dev container orchestration |

---

## 5. Frontend Architectural Rules

> [!IMPORTANT] Three hard rules in `frontend/`
> 1. **Page height:** Pages inside `MainLayout` must use `min-h-[calc(100vh-4rem)]`, never `min-h-screen` (prevents phantom scrollbars from `pt-16`).
> 2. **Modal portals:** Every full-viewport modal must use `createPortal(..., document.body)` with `z-[100]` (`Navbar` owns `z-50`).
> 3. **Tab titles:** Every page sets its document title via `useDocumentTitle("...")` rather than raw `document.title = ...`.
