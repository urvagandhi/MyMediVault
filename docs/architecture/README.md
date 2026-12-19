# MyMediVault — Architecture Documentation

> [!NOTE]
> Central architecture index for **MyMediVault** — a multi-tenant hospital records system across an **Android app** (Kotlin + Room + WorkManager), a **React web console** (Vite + Tailwind), an **Express.js API** (Node 20 + MongoDB + Redis), and a **Python PDF compression sidecar** (FastAPI + GhostScript).

## Architecture Guides

| Document | Coverage |
| :--- | :--- |
| [System Architecture & Stack](./system-architecture-and-stack.md) | System context & trust boundaries, backend layered lifecycle, service dependency graph, repo layout, and frontend rules |
| [Data Model & Database Schema](./data-model-and-database-schema.md) | Full MongoDB ER diagram, sidecar cache schema, atomic Patient ID generation, and nightly 90-day auto-delete cron |
| [Auth, Sessions & Security](./auth-sessions-and-security.md) | Auth state machine, 2-step Auth Code login, JWT/refresh rotation, biometric RSA, session lifecycle, forgot password, and Cloudflare IP |
| [File Pipeline & Compression Sidecar](./file-pipeline-and-compression-sidecar.md) | Online/offline upload pipeline, sidecar Tier 0–4 compression, download orchestration, `DownloadWorker`, and notifications |
| [Frontend & Android Architecture](./frontend-and-android-architecture.md) | React 24-route tree, `MainLayout`, Android package map, navigation graph, Room schema, WorkManager workers, heartbeat, and FCM |

## Related Repository Docs

- [CLAUDE.md](../../CLAUDE.md) — Canonical engineering reference
- [docs/audit/README.md](../audit/README.md) — Full codebase audit reports
- [docs/audit/03-architecture-diagrams.md](../audit/03-architecture-diagrams.md) — Source-cited 30-diagram audit
