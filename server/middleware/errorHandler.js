import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createErrorHandler(logger, isProduction = false) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Invalid request payload.',
        issues: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }

    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }

    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: 'FILE_TOO_LARGE',
        message: 'Uploaded file exceeds the maximum allowed size.',
      });
    }

    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'CONFLICT',
        message: 'A record with the same unique value already exists.',
      });
    }

    if (err?.code === '23503') {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Referenced record does not exist or cannot be removed while in use.',
      });
    }

    if (err?.code === '22P02' || err?.code === '23502') {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Invalid or missing required database field value.',
      });
    }

    const errMsg = String(err?.message || '');
    const isDbTimeout =
      err?.code === '57014' ||
      err?.code === 'ETIMEDOUT' ||
      /query read timeout|connection terminated due to connection timeout|statement timeout/i.test(errMsg);
    if (isDbTimeout) {
      logger?.error('Database timeout error', {
        method: req.method,
        path: req.originalUrl,
        code: err?.code || null,
      });
      return res.status(504).json({
        error: 'GATEWAY_TIMEOUT',
        message: 'The database took too long to respond. Please try again.',
      });
    }

    const isDbUnavailable =
      ['ECONNREFUSED', 'ECONNRESET', '57P01', '57P03', '08001', '08004', '08006'].includes(err?.code);
    if (isDbUnavailable) {
      logger?.error('Database unavailable error', {
        method: req.method,
        path: req.originalUrl,
        code: err?.code || null,
      });
      return res.status(503).json({
        error: 'SERVICE_UNAVAILABLE',
        message: 'Database service is temporarily unavailable. Please try again shortly.',
      });
    }

    logger?.error('Unhandled API error', {
      method: req.method,
      path: req.originalUrl,
      message: err?.message,
    });

    return res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: isProduction ? 'An unexpected server error occurred.' : (err?.message || 'Internal server error'),
    });
  };
}
