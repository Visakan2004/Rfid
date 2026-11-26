export function createRateLimiter({ maxRequests = 10, windowMs = 15 * 60 * 1000, keyFn } = {}) {
  const buckets = new Map();

  function cleanup(now) {
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }

  return (req, res, next) => {
    const now = Date.now();
    if (buckets.size > 2000) cleanup(now);

    const key = keyFn ? keyFn(req) : `${req.ip || 'unknown'}:${req.path}`;
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'RATE_LIMITED',
        message: `Too many requests. Please wait ${retryAfterSec} seconds before retrying.`,
        retryAfterSec,
      });
    }

    return next();
  };
}
