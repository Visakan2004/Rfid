import { Router } from 'express';
import { z } from 'zod';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { generateToken } from '../services/authService.js';

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required').max(150),
  password: z.string().min(1, 'Password is required').max(200),
  rememberMe: z.boolean().optional().default(false),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(10, 'Reset token is required'),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: resetPasswordSchema.shape.newPassword,
});

export function createAuthRoutes({ authService, authMiddleware, loginRateLimiter, config }) {
  const router = Router();

  router.get('/csrf', (req, res) => {
    const token = req.cookies?.[CSRF_COOKIE_NAME] || generateToken(24);
    res.cookie(CSRF_COOKIE_NAME, token, {
      sameSite: 'lax',
      secure: config.cookieSecure,
      httpOnly: false,
      path: '/',
    });
    res.json({ csrfToken: token });
  });

  router.post('/login', loginRateLimiter, async (req, res, next) => {
    try {
      const data = loginSchema.parse(req.body);
      const ipAddress = req.ip || req.socket?.remoteAddress || 'unknown';
      const userAgent = req.get('user-agent') || '';

      const result = await authService.login({
        identifier: data.identifier,
        password: data.password,
        rememberMe: data.rememberMe,
        ipAddress,
        userAgent,
      });

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.code,
          message: result.message,
        });
      }

      authMiddleware.setAuthCookies(res, {
        rawSessionToken: result.rawSessionToken,
        csrfToken: result.csrfToken,
        ttlMs: result.ttlMs,
      });

      return res.json({
        user: result.user,
        expiresAt: result.expiresAt,
        csrfToken: result.csrfToken,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', authMiddleware.authenticate, authMiddleware.verifyCsrf, async (req, res, next) => {
    try {
      const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
      await authService.logout(rawToken, req.ip || 'unknown');
      authMiddleware.clearAuthCookies(res);
      return res.json({ ok: true, message: 'Logged out successfully.' });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/me', authMiddleware.authenticate, (req, res) => {
    res.json({
      user: req.auth.user,
      csrfToken: req.auth.session.csrf_token,
      expiresAt: req.auth.session.expires_at,
    });
  });

  router.post('/forgot-password', loginRateLimiter, async (req, res, next) => {
    try {
      const { email } = forgotPasswordSchema.parse(req.body);
      const result = await authService.requestPasswordReset(email, req.ip || 'unknown');
      res.json({
        ok: true,
        message: 'If an active account matches that email, password reset instructions have been issued.',
        ...result,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reset-password', loginRateLimiter, async (req, res, next) => {
    try {
      const data = resetPasswordSchema.parse(req.body);
      const result = await authService.resetPassword({
        token: data.token,
        newPassword: data.newPassword,
        ipAddress: req.ip || 'unknown',
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: 'RESET_FAILED', message: result.message });
      }
      return res.json({ ok: true, message: 'Password has been reset successfully. You may now sign in.' });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/change-password', authMiddleware.authenticate, authMiddleware.verifyCsrf, async (req, res, next) => {
    try {
      const data = changePasswordSchema.parse(req.body);
      const result = await authService.changePassword({
        userId: req.auth.user.id,
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
        ipAddress: req.ip || 'unknown',
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: 'PASSWORD_CHANGE_FAILED', message: result.message });
      }
      return res.json({ ok: true, message: 'Password updated successfully.' });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
