# SafarGo – Railway Production Deployment Guide

This guide describes how to deploy **SafarGo** (`backend/`, `web/`, and `mobile/` configuration) on **Railway** under a consolidated billing account, cleanly separating what is **already implemented in the codebase** from what **you must configure or provision manually inside Railway**.

---

## Implemented in Code vs. Manual Railway Setup

| Capability | Status in Codebase | Manual Step Required in Railway |
| --- | --- | --- |
| Dynamic `PORT` & `0.0.0.0` binding | Implemented (`backend/src/server.ts`, `web/server.mjs`) | None (Railway injects `PORT`) |
| Liveness & Readiness Probes | Implemented (`GET /health`, `GET /ready`) | Configure `/health` in service settings (`railway.toml` sets it automatically) |
| PostgreSQL Pool, Failover Retries & Migrations | Implemented (`backend/src/db.ts`, `001_init.sql`) | Provision **PostgreSQL** service & link `DATABASE_URL` |
| Shared Multi-Replica Locks & Sessions | Implemented (`seat_locks`, `refund_payout_locks`, `qr_checkins`, `sessions`, `pg_try_advisory_lock`) | Enable multiple replicas in Railway Service Scaling (Pro/Scale plan) |
| PostgreSQL HA & Automated Backups | App handles transient failover retries & timeouts cleanly | Enable **PostgreSQL HA** and **Backups** on your Railway Postgres service (paid plan) |
| Private S3-Compatible Object Storage | Implemented (`backend/src/storage.ts`, `/api/files/*`) | Provision Railway **Object Storage Bucket** (or Cloudflare R2 / AWS S3) & set `S3_*` variables |
| Security Headers, Rate Limits, CORS, Webhook HMAC | Implemented (`helmet`, `express-rate-limit`, `ALLOWED_ORIGINS`, `POST /api/payments/webhook`) | Set strong secrets (`PAYMENT_SIGNING_SECRET`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS`) |
| Production Frontend SPA Server & Env URLs | Implemented (`web/server.mjs`, `VITE_API_URL`, `EXPO_PUBLIC_API_URL`) | Set `VITE_API_URL` and `VITE_WS_URL` in Railway Web Service Variables |

---

## 1. Create the Railway Project
1. Log in to [railway.app](https://railway.app) using your consolidated billing account.
2. Click **New Project** → **Empty Project** and name it **SafarGo Production**.

## 2. Connect Your GitHub Repository
1. Push the clean repository to GitHub (`.gitignore` excludes all `.env`, `node_modules/`, `dist/`, and local `backend/data/*.json` files).
2. Inside the Railway project, click **+ Create** → **GitHub Repo** and authorize your SafarGo repository.

## 3. Provision PostgreSQL
1. Click **+ Create** → **Database** → **Add PostgreSQL**.
2. Wait until the Postgres service reaches **Healthy / Active**.
3. Open Postgres → **Variables** and note `DATABASE_URL` (and `DATABASE_PRIVATE_URL` for private mesh networking).

## 4. Deploy the Node.js Backend Service
1. Click **+ Create** → **GitHub Repo** → select your SafarGo repository.
2. Open **Settings** → **Source** → set **Root Directory** to `/backend`.
3. Railway automatically reads `backend/railway.toml`:
   - **Build Command:** `npm ci && npm run build` (compiles TypeScript and copies `src/migrations` into `dist/migrations`).
   - **Start Command:** `npm run start` (`node dist/server.js`).
   - **Healthcheck Path:** `/health` (returns HTTP `200`; `/ready` checks live PostgreSQL `SELECT 1`).
   - *(Optional Docker build)*: You can alternatively switch Builder to **Dockerfile** to use `backend/Dockerfile` (`node:22-alpine` + `ttf-dejavu` for PDFKit font rendering).

## 5. Configure Private Networking & Environment Variables (Backend)
In the **Backend Service → Variables** tab, configure:

```env
NODE_ENV=production

# Use Railway Private Networking URL (zero egress fees, internal mesh)
DATABASE_URL=${{Postgres.DATABASE_PRIVATE_URL}}
PG_POOL_MAX=20
PG_CONNECT_TIMEOUT_MS=5000
PG_STATEMENT_TIMEOUT_MS=15000
PG_QUERY_TIMEOUT_MS=15000

# Security & Strict CORS (replace with your actual Web Service / custom domains)
ALLOWED_ORIGINS=https://safargo-web-production.up.railway.app,https://safargo.in
PAYMENT_SIGNING_SECRET=<generate-64-char-random-hex>
ADMIN_EMAIL=admin@safargo.in
ADMIN_PASSWORD=<strong-unique-admin-password>

# Twilio SMS & Verify v2 (optional until SMS OTP enabled)
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_VERIFY_SERVICE_SID=...

# SMTP Email Delivery
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM=SafarGo <no-reply@safargo.in>
```

> **Note:** On `.railway.internal` private URLs, `backend/src/db.ts` disables public-CA TLS automatically (because Railway's private WireGuard mesh handles encryption). If connecting via a public Postgres URL, set `PG_SSL=require`.

## 6. Enable PostgreSQL High Availability & Backups *(Manual Paid Plan Feature)*
* **Note:** Multi-node PostgreSQL HA, read replicas, and automated scheduled backups are **not** active automatically just from code support.
1. Open the **Postgres Service → Settings → High Availability / Replicas** and enable HA if your Railway plan supports it.
2. Enable **Scheduled Backups** in Postgres → **Backups**.
3. Once ready to scale the API horizontally, go to **Backend Service → Settings → Scaling** and increase **Replicas** (`2+`). SafarGo coordinates background hold-expiry sweeps via PostgreSQL `pg_try_advisory_lock`, stores sessions and rate limits in Postgres, and prevents cross-replica races on seats (`seat_locks` PK), QR onboarding (`qr_checkins` PK), webhooks (`payment_webhook_idempotency` PK), and refunds (`refund_payout_locks` PK).

## 7. Configure Persistent Private Object Storage
1. Provision a Railway **Storage Bucket** (S3-compatible) or external S3 / Cloudflare R2 bucket with **private access** (public listing disabled).
2. Add these variables to **Backend Service → Variables**:
   ```env
   S3_BUCKET=safargo-private-docs
   S3_REGION=auto
   S3_ENDPOINT=https://<your-s3-endpoint>
   S3_ACCESS_KEY_ID=<key-id>
   S3_SECRET_ACCESS_KEY=<secret-key>
   S3_FORCE_PATH_STYLE=true
   ```
3. Uploaded KYC documents, bus photos, and operator documents use `POST /api/files/upload` (validated MIME `JPEG/PNG/WEBP/PDF`, 5 MB limit) and are accessible only via `GET /api/files/:id` with strict owner/admin RBAC returning a 5-minute pre-signed S3 URL.

## 8. Deploy the Web Frontend (`web/`)
1. Click **+ Create** → **GitHub Repo** → select your SafarGo repository.
2. Open **Settings → Source → Root Directory** → `/web`.
3. In **Web Service → Variables** (Vite requires these at **build time**):
   ```env
   VITE_API_URL=https://<your-backend-domain>.up.railway.app/api
   VITE_WS_URL=wss://<your-backend-domain>.up.railway.app/ws/tracking
   VITE_CARTO_API_KEY=<your-carto-key-optional>
   ```
4. `web/railway.toml` runs `npm ci && npm run build` and starts `node server.mjs` (`0.0.0.0:$PORT`) with SPA fallback routing for `/`, `/search-results`, `/operator`, `/agent`, `/admin`, and `/booking/*`.

## 9. Configure Production Domains & Cross-Origin Auth
1. Generate public Railway domains (or bind custom domains like `safargo.in` and `api.safargo.in`) under each service's **Settings → Networking → Public Networking**.
2. Verify **WebSockets** and **TLS** work on `wss://api.safargo.in/ws/tracking` (Railway supports WSS natively on HTTPS ports).
3. Update `ALLOWED_ORIGINS` on the Backend service to include exact `https://` frontend origins, then update `VITE_API_URL` / `VITE_WS_URL` on the Web service and trigger a rebuild of `web/`.
4. For the React Native **Mobile App** (`mobile/`), build production binaries via EAS Build with:
   ```env
   EXPO_PUBLIC_API_URL=https://api.safargo.in/api
   EXPO_PUBLIC_WS_URL=wss://api.safargo.in/ws/tracking
   ```

## 10. Database Migrations Procedure
* **Automatic Startup Migration:** When `DATABASE_URL` is set, `store.initPersistence()` in `backend/src/server.ts` acquires an advisory transaction lock (`pg_advisory_xact_lock(72839104)`) and applies any new `.sql` files from `dist/migrations/` once into `schema_migrations`.
* **Best Practice:** Never run destructive `DROP` migrations directly in production; always add forward-only `002_*.sql`, `003_*.sql` scripts.

## 11. Deployment Verification Checklist
After deploying:
1. Check `GET https://<backend-domain>/health` → expects HTTP `200`, `ok: true`.
2. Check `GET https://<backend-domain>/ready` → expects HTTP `200`, `database.connected: true`.
3. Open `https://<web-domain>/` → test Homepage search, India ↔ Saudi Arabia switcher, Bus Results, Seat Selection, Payment Checkout, Ticket PDF download, and Live WebSocket GPS Radar.
4. Open `https://<web-domain>/operator` & `/admin` → verify login, KYC upload/view, refund reopen/approve, and settlements.

## 12. Monitoring Logs & Restoring Backups
* **Logs:** Open **Backend Service → Logs**. All events emit structured JSON lines with `timestamp`, `level`, `instanceId`, and `requestId` (passwords, tokens, OTPs, and DB credentials are automatically redacted).
* **Backup Restore:**
  1. In **Railway Postgres → Backups**, choose a point-in-time snapshot or daily backup and select **Restore** (or restore into a new staging Postgres service first to verify data integrity).
  2. Point `DATABASE_URL` to the verified database instance and restart the Backend replicas.
