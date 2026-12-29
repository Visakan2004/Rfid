import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EPHEMERAL_DEV_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_DEV_RFID_KEY = crypto.randomBytes(24).toString('hex');

function toInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function isPlaceholderSecret(val) {
  const s = String(val || '').trim().toLowerCase();
  return !s || s.includes('change-this') || s.includes('dev-rfid') || s.includes('example');
}

export function loadConfig(overrides = {}) {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const dbPathRaw = overrides.dbPath ?? process.env.DB_PATH ?? './data/rfid_analytics.sqlite';
  const databaseUrl = String(overrides.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  const dbClientRaw = String(overrides.dbClient || process.env.DB_CLIENT || (databaseUrl ? 'postgres' : 'sqlite')).trim().toLowerCase();
  const dbClient = dbClientRaw === 'postgres' || dbClientRaw === 'postgresql' || dbClientRaw === 'pg' ? 'postgres' : 'sqlite';
  const uploadDirRaw = overrides.uploadDir ?? process.env.UPLOAD_DIR ?? './data/uploads';

  const rawSessionSecret = overrides.sessionSecret ?? process.env.SESSION_SECRET;
  const rawRfidApiKey = overrides.rfidApiKey ?? process.env.RFID_API_KEY;

  if (isProduction) {
    if (isPlaceholderSecret(rawSessionSecret) || String(rawSessionSecret).length < 32) {
      throw new Error('FATAL: Production SESSION_SECRET must be set to a non-default secret of at least 32 characters.');
    }
    if (isPlaceholderSecret(rawRfidApiKey) || String(rawRfidApiKey).length < 16) {
      throw new Error('FATAL: Production RFID_API_KEY must be set to a non-default key of at least 16 characters.');
    }
  }

  return {
    rootDir: ROOT_DIR,
    nodeEnv,
    isProduction,
    port: toInt(overrides.port ?? process.env.PORT, 3001),
    clientOrigin: overrides.clientOrigin ?? process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
    dbPath: dbPathRaw === ':memory:' ? ':memory:' : path.resolve(ROOT_DIR, dbPathRaw),
    databaseUrl,
    dbClient,
    uploadDir: path.resolve(ROOT_DIR, uploadDirRaw),
    sessionSecret: rawSessionSecret && !isPlaceholderSecret(rawSessionSecret) ? rawSessionSecret : EPHEMERAL_DEV_SESSION_SECRET,
    sessionTtlHours: toInt(overrides.sessionTtlHours ?? process.env.SESSION_TTL_HOURS, 12),
    rememberMeDays: toInt(overrides.rememberMeDays ?? process.env.REMEMBER_ME_DAYS, 14),
    cookieSecure: toBool(overrides.cookieSecure ?? process.env.COOKIE_SECURE, isProduction),
    loginRateLimitMax: toInt(overrides.loginRateLimitMax ?? process.env.LOGIN_RATE_LIMIT_MAX, 10),
    loginRateLimitWindowMin: toInt(overrides.loginRateLimitWindowMin ?? process.env.LOGIN_RATE_LIMIT_WINDOW_MIN, 15),
    lockoutThreshold: toInt(overrides.lockoutThreshold ?? process.env.LOCKOUT_THRESHOLD, 5),
    lockoutDurationMin: toInt(overrides.lockoutDurationMin ?? process.env.LOCKOUT_DURATION_MIN, 15),
    rfidApiKey: rawRfidApiKey && !isPlaceholderSecret(rawRfidApiKey) ? rawRfidApiKey : EPHEMERAL_DEV_RFID_KEY,
    mqttEnabled: toBool(overrides.mqttEnabled ?? process.env.MQTT_ENABLED, false),
    mqttBrokerUrl: overrides.mqttBrokerUrl ?? process.env.MQTT_BROKER_URL ?? '',
    supabaseUrl: String(overrides.supabaseUrl ?? process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
    supabaseSecretKey: String(overrides.supabaseSecretKey ?? process.env.SUPABASE_SECRET_KEY ?? '').trim(),
    supabaseBuckets: {
      productImages: overrides.supabaseBucketProductImages ?? process.env.SUPABASE_BUCKET_PRODUCT_IMAGES ?? 'product-images',
      datasets: overrides.supabaseBucketDatasets ?? process.env.SUPABASE_BUCKET_DATASETS ?? 'datasets',
      reports: overrides.supabaseBucketReports ?? process.env.SUPABASE_BUCKET_REPORTS ?? 'reports',
      backups: overrides.supabaseBucketBackups ?? process.env.SUPABASE_BUCKET_BACKUPS ?? 'backups',
    },
    logLevel: overrides.logLevel ?? process.env.LOG_LEVEL ?? 'info',
  };
}

export const config = loadConfig();
