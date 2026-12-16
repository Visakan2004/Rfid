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
