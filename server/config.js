import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function toInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

export function loadConfig(overrides = {}) {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const dbPathRaw = overrides.dbPath ?? process.env.DB_PATH ?? './data/rfid_analytics.sqlite';
  const uploadDirRaw = overrides.uploadDir ?? process.env.UPLOAD_DIR ?? './data/uploads';

  return {
    rootDir: ROOT_DIR,
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: toInt(overrides.port ?? process.env.PORT, 3001),
    clientOrigin: overrides.clientOrigin ?? process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
    dbPath: dbPathRaw === ':memory:' ? ':memory:' : path.resolve(ROOT_DIR, dbPathRaw),
    uploadDir: path.resolve(ROOT_DIR, uploadDirRaw),
    sessionSecret: overrides.sessionSecret ?? process.env.SESSION_SECRET ?? 'dev-rfid-analytics-secret-change-in-prod-min-32-chars',
    sessionTtlHours: toInt(overrides.sessionTtlHours ?? process.env.SESSION_TTL_HOURS, 12),
    rememberMeDays: toInt(overrides.rememberMeDays ?? process.env.REMEMBER_ME_DAYS, 14),
    cookieSecure: toBool(overrides.cookieSecure ?? process.env.COOKIE_SECURE, nodeEnv === 'production'),
    loginRateLimitMax: toInt(overrides.loginRateLimitMax ?? process.env.LOGIN_RATE_LIMIT_MAX, 10),
    loginRateLimitWindowMin: toInt(overrides.loginRateLimitWindowMin ?? process.env.LOGIN_RATE_LIMIT_WINDOW_MIN, 15),
    lockoutThreshold: toInt(overrides.lockoutThreshold ?? process.env.LOCKOUT_THRESHOLD, 5),
    lockoutDurationMin: toInt(overrides.lockoutDurationMin ?? process.env.LOCKOUT_DURATION_MIN, 15),
    rfidApiKey: overrides.rfidApiKey ?? process.env.RFID_API_KEY ?? 'dev-rfid-ingestion-key',
    mqttEnabled: toBool(overrides.mqttEnabled ?? process.env.MQTT_ENABLED, false),
    mqttBrokerUrl: overrides.mqttBrokerUrl ?? process.env.MQTT_BROKER_URL ?? '',
    logLevel: overrides.logLevel ?? process.env.LOG_LEVEL ?? 'info',
  };
}

export const config = loadConfig();
