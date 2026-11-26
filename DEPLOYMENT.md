# RetailPulse RFID Customer Interaction Analytics — Deployment & Operations Guide

## 1. Architecture Overview
- **Backend**: Node.js v24 (ESM) + Express + WebSockets (`ws`)
- **Database**: SQLite (`node:sqlite` WAL mode) with versioned SQL migrations (`server/db/migrations/`)
- **Frontend**: React 19 + Vite + Tailwind CSS + Chart.js + Lucide Icons
- **Security**: `bcryptjs` password hashing, `httpOnly` session cookies, Double-Submit CSRF protection, Helmet CSP/headers, progressive account lockout, rate limiting, and immutable audit logging.

---

## 2. Environment Configuration
Copy `.env.example` to `.env` and set production secrets before starting:
```env
NODE_ENV=production
PORT=3001
CLIENT_ORIGIN=https://analytics.yourdomain.com
DB_PATH=/var/lib/retailpulse/rfid_analytics.sqlite
UPLOAD_DIR=/var/lib/retailpulse/uploads
SESSION_SECRET=<generate-64-char-cryptographically-random-hex>
COOKIE_SECURE=true
RFID_API_KEY=<generate-unique-hardware-gateway-api-key>
```

---

## 3. Build, Migrate, and Start
```bash
npm ci --omit=dev
npm run migrate
# Optional for evaluation/staging only (loads demo accounts & simulated events):
npm run seed
npm run build
NODE_ENV=production node server/index.js
```
When `dist/` is built, the Express server serves both `/api/*`, `/ws`, and the production React SPA from a single origin.

---

## 4. HTTPS & Reverse Proxy (Nginx Example)
Terminate TLS 1.3 at Nginx or your cloud load balancer and forward WebSocket upgrades:
```nginx
server {
    listen 443 ssl http2;
    server_name analytics.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/analytics.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/analytics.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

---

## 5. Hardware RFID Reader Integration
Configure UHF RFID readers or edge gateways (Impinj R700 / Zebra FX9600 / MQTT bridge) to push detection payloads to:
- **HTTP Event Ingestion**: `POST /api/rfid/ingest`
  - Header: `X-RFID-API-Key: <RFID_API_KEY>`
  - Payload: `{ "eventId": "...", "tagEpc": "E280...", "readerCode": "RDR-NYC-01", "rssi": -52.4, "antennaPort": 1, "timestamp": "2026-11-25T10:00:00.000Z" }`
- **Reader Heartbeat**: `POST /api/rfid/readers/heartbeat`
  - Header: `X-RFID-API-Key: <RFID_API_KEY>`
  - Payload: `{ "readerCode": "RDR-NYC-01", "status": "online", "cpuTemp": 43.2, "uptimeSec": 120000 }`

Mark physical readers with `is_live_hardware = true` in **RFID Management -> RFID Readers** to enable automated offline alerts.

---

## 6. Backup & Recovery Strategy
Because SQLite runs in WAL mode, perform consistent online backups using SQLite's backup API or `sqlite3`:
```bash
sqlite3 /var/lib/retailpulse/rfid_analytics.sqlite ".backup '/var/backups/retailpulse/rfid_$(date +%F_%H%M).sqlite'"
```
Also back up `/var/lib/retailpulse/uploads` alongside the database snapshot on a daily cron schedule, and configure data retention days in **Settings -> Data Retention**.

---

## 7. Core API Endpoints Reference
- `POST /api/auth/login` | `POST /api/auth/logout` | `GET /api/auth/me` | `POST /api/auth/forgot-password` | `POST /api/auth/reset-password`
- `GET /api/analytics/executive` | `GET /api/analytics/interactions` | `GET /api/analytics/products` | `GET /api/analytics/zones` | `GET /api/analytics/business-intelligence`
- `POST /api/analytics/recalculate-sessions`
- `GET/POST/PUT/DELETE /api/rfid/readers` | `GET/POST/PUT/DELETE /api/rfid/tags` | `GET /api/rfid/events` | `POST /api/rfid/ingest` | `POST /api/rfid/import-csv`
- `GET /api/reports/preview` | `POST /api/reports/export` (pdf/csv/xlsx) | `GET /api/reports/history`
- `GET/POST/PUT /api/admin/users` | `GET/PUT /api/admin/roles` | `GET /api/admin/audit-logs`
- `GET/PUT /api/settings` | `POST /api/settings/retention-cleanup` | `GET /api/notifications`
