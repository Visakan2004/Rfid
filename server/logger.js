const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const SENSITIVE_KEY_RE = /(password|secret|token|apikey|api_key|authorization|cookie|hash)/i;

function sanitizeMeta(value, depth = 0) {
  if (value === null || value === undefined || depth > 5) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeMeta(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : sanitizeMeta(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function createLogger(level = 'info') {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function log(lvl, message, meta = undefined) {
    if ((LEVELS[lvl] ?? 2) > threshold) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level: lvl,
      message,
      ...(meta ? { meta: sanitizeMeta(meta) } : {}),
    };
    const line = JSON.stringify(entry);
    if (lvl === 'error') {
      console.error(line);
    } else if (lvl === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return {
    error: (msg, meta) => log('error', msg, meta),
    warn: (msg, meta) => log('warn', msg, meta),
    info: (msg, meta) => log('info', msg, meta),
    debug: (msg, meta) => log('debug', msg, meta),
  };
}
