export const SESSION_COOKIE_NAME = 'rfid_session';
export const CSRF_COOKIE_NAME = 'rfid_csrf';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createAuthMiddleware(authService, config) {
  function setAuthCookies(res, { rawSessionToken, csrfToken, ttlMs }) {
    const baseOpts = {
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: ttlMs,
    };

    res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
      ...baseOpts,
      httpOnly: true,
    });

    res.cookie(CSRF_COOKIE_NAME, csrfToken, {
      ...baseOpts,
      httpOnly: false,
    });
  }

  function clearAuthCookies(res) {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
  }

  async function authenticate(req, res, next) {
    try {
      const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
      const validated = await authService.validateSession(rawToken);
      if (!validated) {
        return res.status(401).json({
          error: 'UNAUTHORIZED',
          message: 'Authentication required. Please sign in.',
        });
      }

      req.auth = validated;
      return next();
    } catch (err) {
      return next(err);
    }
  }

  function verifyCsrf(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!req.auth) return next();

    const headerToken = req.get('x-csrf-token');
    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    if (!headerToken || !cookieToken || headerToken !== cookieToken || headerToken !== req.auth.session.csrf_token) {
      return res.status(403).json({
        error: 'CSRF_INVALID',
        message: 'Invalid or missing CSRF token.',
      });
    }
    return next();
  }

  function requirePermission(permissionCode) {
    return (req, res, next) => {
      if (!req.auth) {
        return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      if (req.auth.user.roleSlugs.includes('super_admin') || req.auth.user.roleSlugs.includes('owner')) {
        return next();
      }
      if (!req.auth.user.permissions.includes(permissionCode)) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: `Missing required permission: ${permissionCode}`,
        });
      }
      return next();
    };
  }

  function requireAnyPermission(permissionCodes) {
    return (req, res, next) => {
      if (!req.auth) {
        return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      if (req.auth.user.roleSlugs.includes('super_admin') || req.auth.user.roleSlugs.includes('owner')) {
        return next();
      }
      const hasAny = permissionCodes.some((code) => req.auth.user.permissions.includes(code));
      if (!hasAny) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'You do not have permission to perform this action.',
        });
      }
      return next();
    };
  }

  const ROLE_ALIASES = {
    owner: 'super_admin',
    super_admin: 'owner',
    administrator: 'store_manager',
    store_manager: 'administrator',
    operator: 'staff',
    staff: 'operator',
  };

  function requireRole(...allowedSlugs) {
    return (req, res, next) => {
      if (!req.auth) {
        return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const hasRole = req.auth.user.roleSlugs.some(
        (slug) => allowedSlugs.includes(slug) || allowedSlugs.includes(ROLE_ALIASES[slug])
      );
      if (!hasRole) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Your role is not authorized for this resource.',
        });
      }
      return next();
    };
  }

  return {
    setAuthCookies,
    clearAuthCookies,
    authenticate,
    verifyCsrf,
    requirePermission,
    requireAnyPermission,
    requireRole,
  };
}
