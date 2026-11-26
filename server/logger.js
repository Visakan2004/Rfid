const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

export function createLogger(level = 'info') {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function log(lvl, message, meta = undefined) {
    if ((LEVELS[lvl] ?? 2) > threshold) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level: lvl,
      message,
      ...(meta ? { meta } : {}),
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
