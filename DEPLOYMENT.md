# RetailPulse — Enterprise RFID Product Interaction Analytics Deployment Guide

## 1. Architecture Overview
- **Backend**: Node.js v24 (ESM) + Express + WebSockets (`ws`)
- **Database**: SQLite (`node:sqlite` WAL mode) with versioned SQL migrations (`server/db/migrations/001`–`005`)
- **Frontend**: React 19 + Vite 6 + React Router 7 + Tailwind CSS 4 + Chart.js + Lucide React
- **Security**: `bcryptjs` password hashing, `httpOnly` session cookies, Double-Submit CSRF protection, Helmet CSP/headers, progressive account lockout, per-route rate limiting, `crypto.timingSafeEqual` gateway authentication, secret redaction in structured logs, and immutable audit logging.
- **Privacy Guarantee**: Analytics evaluate garment/product activity (`product_id`, `epc`, zone transitions, fitting-room evidence, POS outcomes) — no shopper identity or customer-level tracking.

---

## 2. Environment Configuration
Copy `.env.example` to `.env` and configure production secrets before starting. In `NODE_ENV=production`, startup **fails closed** if `SESSION_SECRET` (< 32 chars) or `RFID_API_KEY` (< 16 chars) are missing or contain placeholder values.

```env
NODE_ENV=production
PORT=3001
CLIENT_ORIGIN=https://analytics.yourdomain.com
DB_PATH=/var/lib/retailpulse/rfid_analytics.sqlite
UPLOAD_DIR=/var/lib/retailpulse/uploads
SESSION_SECRET=<generate-64-char-cryptographically-random-hex>
COOKIE_SECURE=true
RFID_API_KEY=<generate-unique-hardware-gateway-api-key>
LOG_LEVEL=info
```

---

## 3. Build, Migrate, and Start
```bash
npm ci --omit=dev
npm run migrate
# Optional (evaluation/staging): seeds 500 fashion garments (300 Women's / 200 Men's),
# 6 logical zones (Z01-Z06), 4 virtual readers (VR-01-VR-04), and 30-day deterministic baseline:
npm run seed
npm run build
NODE_ENV=production node server/index.js
```
When `dist/` is built, the Express server serves `/api/*`, `/ws`, and the production React SPA from a single origin.

---

## 4. Two Independent RFID Pipelines
RetailPulse strictly separates synthetic and physical telemetry (`pipeline = 'synthetic' | 'physical'`):

1. **Pipeline A — Synthetic RFID & Simulation Studio**:
   - Four configurable virtual readers (`VR-01`..`VR-04`) mapped many-to-many to six logical zones (`Z01`–`Z06`).
   - Reproducible 30-day baseline (`is_baseline = 1`) plus interactive Simulation Studio runs (`is_baseline = 0`) across 11 scenarios (`normal_retail`, `high_activity`, `low_activity`, `fitting_room`, `sale_confirmation`, `return_to_rack`, `unclassified_movement`, `duplicate_reads`, `missed_reads`, `reader_offline`, `reader_recovery`).
   - **Safe Reset Rule**: Studio Reset removes only `is_baseline = 0` runs/events/sessions; the 30-day baseline (`is_baseline = 1`) and all `pipeline = 'physical'` data remain untouched. Baseline regeneration requires explicit confirmation.
2. **Pipeline B — Physical RFID (Future Skanixa ZX-OH Adapter — Pending)**:
   - Status: **Pending** until official Skanixa ZX-OH documentation and verified sample hardware payloads are available.
   - Endpoint: `POST /api/rfid/physical/ingest` and `GET /api/rfid/physical/status` (requires `X-RFID-API-Key: <RFID_API_KEY>`).
   - Never silently merges physical reads with synthetic simulation metrics unless the user explicitly chooses `source=all`.

---

## 5. Signal-Loss & Outcome Classification Rules
- **Signal Loss**: Distinguishes `last_successful_detection`, `inferred_loss_start_at`, and `confirmed_loss_at` using configurable `signal_loss_threshold_sec`.
- **Outcomes**:
  - `SOLD`: Requires matching POS / billing evidence (`pos_transactions`) — never inferred solely from disappearance.
  - `TRIED`: Requires fitting-room zone (`Z03` / `Z04`) detection evidence.
  - `RETURNED`: Fitting-room or browsing interaction followed by configured return-to-rack detection within `return_threshold_sec`.
  - `UNCLASSIFIED`: Insufficient evidence for another outcome.

---

## 6. Backup & Recovery Strategy
Because SQLite runs in WAL mode, perform consistent online backups:
```bash
sqlite3 /var/lib/retailpulse/rfid_analytics.sqlite ".backup '/var/backups/retailpulse/rfid_$(date +%F_%H%M).sqlite'"
```
Also back up `UPLOAD_DIR` alongside database snapshots and manage retention policies under **Settings -> Data Retention**.

---

## 7. Core API Reference
- **Auth**: `POST /api/auth/login` | `POST /api/auth/logout` | `GET /api/auth/me` | `POST /api/auth/forgot-password` | `POST /api/auth/reset-password`
- **Analytics**: `GET /api/analytics/executive` | `GET /api/analytics/interactions` | `GET /api/analytics/products` | `GET /api/analytics/zones` | `GET /api/analytics/business-intelligence` | `GET /api/analytics/overhead`
- **Simulation Studio**: `GET /api/simulation/status` | `POST /api/simulation/{start,pause,resume,stop,reset,regenerate-baseline}` | `POST /api/simulation/readers/configure`
- **RFID & Physical Adapter**: `GET/POST/PUT/DELETE /api/rfid/readers` | `GET/POST/PUT/DELETE /api/rfid/tags` | `GET /api/rfid/events` | `GET /api/rfid/signal-loss` | `POST /api/rfid/ingest` | `POST /api/rfid/import-csv` | `GET /api/rfid/physical/status` | `POST /api/rfid/physical/ingest`
- **Reports**: `GET /api/reports/preview` | `POST /api/reports/export` (`pdf`/`csv`/`xlsx`) | `GET /api/reports/history`
- **Admin & Settings**: `GET/POST/PUT /api/admin/users` | `GET/PUT /api/admin/roles` | `GET /api/admin/audit-logs` | `GET/PUT /api/settings`
