import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function createAuthService(db, config, logger) {
  const adb = ensureAsyncDb(db);
  const bcryptRounds = config.nodeEnv === 'test' ? 4 : 10;

  function hashPassword(plainText) {
    return bcrypt.hashSync(plainText, bcryptRounds);
  }

  function verifyPassword(plainText, hash) {
    return bcrypt.compareSync(plainText, hash);
  }

  async function verifyPasswordAsync(plainText, hash) {
    return bcrypt.compare(plainText, hash);
  }

  async function getUserAuthContext(userId) {
    const userQuery = adb.get(
      `
      SELECT u.id, u.username, u.email, u.full_name, u.status, u.assigned_store_id,
             u.last_login_at, u.preferences_json, u.created_at, s.name AS assigned_store_name
      FROM users u
      LEFT JOIN stores s ON s.id = u.assigned_store_id
      WHERE u.id = ? AND u.deleted_at IS NULL
    `,
      [userId]
    );
    const rolesQuery = adb.all(
      `
      SELECT r.id, r.name, r.slug
      FROM roles r
      JOIN user_roles ur ON ur.role_id = r.id
      WHERE ur.user_id = ?
      ORDER BY r.id ASC
    `,
      [userId]
    );
    const permsQuery = adb.all(
      `
      SELECT DISTINCT p.code
      FROM permissions p
      JOIN role_permissions rp ON rp.permission_id = p.id
      JOIN user_roles ur ON ur.role_id = rp.role_id
      WHERE ur.user_id = ?
      ORDER BY p.code ASC
    `,
      [userId]
    );

    const [user, roles, permissionsRows] = await Promise.all([userQuery, rolesQuery, permsQuery]);

    if (!user) return null;

    const ROLE_LABELS = {
      super_admin: 'Owner',
      owner: 'Owner',
      store_manager: 'Administrator',
      administrator: 'Administrator',
      analyst: 'Analyst',
      staff: 'Operator',
      operator: 'Operator',
    };

    return {
      ...user,
      preferences: safeParseJson(user.preferences_json, {}),
      roles,
      roleSlugs: roles.map((r) => r.slug),
      primaryRole: ROLE_LABELS[roles[0]?.slug] ?? roles[0]?.name ?? 'User',
      permissions: permissionsRows.map((p) => p.code),
    };
  }

  async function login({ identifier, password, rememberMe = false, ipAddress = 'unknown', userAgent = '' }) {
    const loginStartMs = Date.now();
    const normalized = String(identifier || '').trim().toLowerCase();
    const lookupStartMs = Date.now();
    const user = await adb.get(
      `
      SELECT id, username, email, full_name, password_hash, status, assigned_store_id,
             failed_login_attempts, locked_until, deleted_at
      FROM users
      WHERE (LOWER(email) = ? OR LOWER(username) = ?) AND deleted_at IS NULL
    `,
      [normalized, normalized]
    );
    const userLookupMs = Date.now() - lookupStartMs;

    const now = new Date();
    const nowIso = now.toISOString();

    if (!user) {
      await Promise.all([
        adb.run(
          `
          INSERT INTO login_attempts (identifier, ip_address, success, failure_reason)
          VALUES (?, ?, 0, 'invalid_credentials')
        `,
          [normalized, ipAddress]
        ),
        recordAudit(adb, {
          actorEmail: normalized,
          action: 'auth.login_failed',
          resourceType: 'auth',
          ipAddress,
          metadata: { reason: 'user_not_found' },
        }),
      ]);
      return { ok: false, status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email/username or password.' };
    }

    if (user.status === 'inactive') {
      await Promise.all([
        adb.run(
          `
          INSERT INTO login_attempts (identifier, ip_address, success, failure_reason)
          VALUES (?, ?, 0, 'account_inactive')
        `,
          [normalized, ipAddress]
        ),
        recordAudit(adb, {
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'auth.login_failed',
          resourceType: 'user',
          resourceId: user.id,
          ipAddress,
          metadata: { reason: 'account_inactive' },
        }),
      ]);
      return { ok: false, status: 403, code: 'ACCOUNT_INACTIVE', message: 'Your account is deactivated. Contact an administrator.' };
    }

    // Check active lockout
    if (user.status === 'locked' || (user.locked_until && new Date(user.locked_until) > now)) {
      if (user.locked_until && new Date(user.locked_until) <= now && user.status === 'locked') {
        await adb.run(`UPDATE users SET status = 'active', failed_login_attempts = 0, locked_until = NULL WHERE id = ?`, [user.id]);
      } else {
        const retryMinutes = user.locked_until
          ? Math.max(1, Math.ceil((new Date(user.locked_until).getTime() - now.getTime()) / 60000))
          : config.lockoutDurationMin;
        await adb.run(
          `
          INSERT INTO login_attempts (identifier, ip_address, success, failure_reason)
          VALUES (?, ?, 0, 'account_locked')
        `,
          [normalized, ipAddress]
        );
        return {
          ok: false,
          status: 423,
          code: 'ACCOUNT_LOCKED',
          message: `Account temporarily locked due to repeated failed attempts. Try again in ${retryMinutes} minute(s).`,
        };
      }
    }

    const verifyStartMs = Date.now();
    const passwordValid = await verifyPasswordAsync(password, user.password_hash);
    const passwordVerifyMs = Date.now() - verifyStartMs;
    if (!passwordValid) {
      const nextAttempts = (user.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= config.lockoutThreshold;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + config.lockoutDurationMin * 60 * 1000).toISOString()
        : null;

      await adb.transaction(async (tx) => {
        await tx.run(
          `
          UPDATE users
          SET failed_login_attempts = ?,
              status = CASE WHEN ? = 1 THEN 'locked' ELSE status END,
              locked_until = COALESCE(?, locked_until),
              updated_at = ?
          WHERE id = ?
        `,
          [nextAttempts, shouldLock ? 1 : 0, lockedUntil, nowIso, user.id]
        );
        await tx.run(
          `
          INSERT INTO login_attempts (identifier, ip_address, success, failure_reason)
          VALUES (?, ?, 0, ?)
        `,
          [normalized, ipAddress, shouldLock ? 'locked_after_failures' : 'invalid_password']
        );
        await recordAudit(tx, {
          actorUserId: user.id,
          actorEmail: user.email,
          action: shouldLock ? 'auth.account_locked' : 'auth.login_failed',
          resourceType: 'user',
          resourceId: user.id,
          ipAddress,
          metadata: { attempts: nextAttempts, locked: shouldLock },
        });
      });

      if (shouldLock) {
        return {
          ok: false,
          status: 423,
          code: 'ACCOUNT_LOCKED',
          message: `Account locked for ${config.lockoutDurationMin} minutes after ${config.lockoutThreshold} failed login attempts.`,
        };
      }
      return { ok: false, status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email/username or password.' };
    }

    // Success: reset failure counters, create session, record audit & load auth context with reduced round-trips
    const writeStartMs = Date.now();
    const sessionId = generateToken(16);
    const rawSessionToken = generateToken(32);
    const tokenHash = sha256(rawSessionToken);
    const csrfToken = generateToken(24);
    const ttlMs = rememberMe
      ? config.rememberMeDays * 24 * 60 * 60 * 1000
      : config.sessionTtlHours * 60 * 60 * 1000;
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    await adb.transaction(async (tx) => {
      await tx.run(
        `
        UPDATE users
        SET failed_login_attempts = 0,
            locked_until = NULL,
            status = 'active',
            last_login_at = ?,
            updated_at = ?
        WHERE id = ?
      `,
        [nowIso, nowIso, user.id]
      );
      await tx.run(
        `
        INSERT INTO sessions (id, user_id, token_hash, csrf_token, remember_me, ip_address, user_agent, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
        [sessionId, user.id, tokenHash, csrfToken, rememberMe ? 1 : 0, ipAddress, userAgent.slice(0, 255), expiresAt]
      );
      await tx.run(
        `
        INSERT INTO login_attempts (identifier, ip_address, success, failure_reason)
        VALUES (?, ?, 1, NULL)
      `,
        [normalized, ipAddress]
      );
      await recordAudit(tx, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.login_success',
        resourceType: 'session',
        resourceId: sessionId,
        ipAddress,
        metadata: { rememberMe: Boolean(rememberMe) },
      });
    });

    const authUser = await getUserAuthContext(user.id);
    const sessionAndContextMs = Date.now() - writeStartMs;
    const totalMs = Date.now() - loginStartMs;

    if (totalMs >= 2000) {
      logger?.warn('Slow login completed', {
        userId: user.id,
        dialect: adb.dialect,
        userLookupMs,
        passwordVerifyMs,
        sessionAndContextMs,
        totalMs,
      });
    } else {
      logger?.info('User logged in', { userId: user.id, totalMs });
    }

    return {
      ok: true,
      rawSessionToken,
      csrfToken,
      expiresAt,
      ttlMs,
      user: authUser,
    };
  }

  async function validateSession(rawSessionToken) {
    if (!rawSessionToken) return null;
    const tokenHash = sha256(rawSessionToken);
    const session = await adb.get(
      `
      SELECT id, user_id, csrf_token, remember_me, expires_at, revoked_at
      FROM sessions
      WHERE token_hash = ?
    `,
      [tokenHash]
    );

    if (!session || session.revoked_at) return null;
    if (new Date(session.expires_at) <= new Date()) {
      await adb.run(`UPDATE sessions SET revoked_at = ? WHERE id = ?`, [new Date().toISOString(), session.id]);
      return null;
    }

    const user = await getUserAuthContext(session.user_id);
    if (!user || user.status !== 'active') {
      return null;
    }

    await adb.run(`UPDATE sessions SET last_activity_at = ? WHERE id = ?`, [new Date().toISOString(), session.id]);
    return { session, user };
  }

  async function logout(rawSessionToken, ipAddress = 'unknown') {
    if (!rawSessionToken) return;
    const tokenHash = sha256(rawSessionToken);
    const session = await adb.get(
      `
      SELECT s.id, s.user_id, u.email
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `,
      [tokenHash]
    );

    if (session) {
      await adb.run(`UPDATE sessions SET revoked_at = ? WHERE id = ?`, [new Date().toISOString(), session.id]);
      await recordAudit(adb, {
        actorUserId: session.user_id,
        actorEmail: session.email,
        action: 'auth.logout',
        resourceType: 'session',
        resourceId: session.id,
        ipAddress,
      });
    }
  }

  async function requestPasswordReset(email, ipAddress = 'unknown') {
    const normalized = String(email || '').trim().toLowerCase();
    const user = await adb.get(
      `
      SELECT id, email, full_name, status FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL
    `,
      [normalized]
    );

    if (!user || user.status === 'inactive') {
      await recordAudit(adb, {
        actorEmail: normalized,
        action: 'auth.password_reset_requested',
        resourceType: 'auth',
        ipAddress,
        metadata: { matched: false },
      });
      return { delivered: true };
    }

    const rawToken = generateToken(24);
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    // Invalidate prior unused tokens
    await adb.run(`UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL`, [
      new Date().toISOString(),
      user.id,
    ]);
    await adb.run(
      `
      INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `,
      [user.id, tokenHash, expiresAt]
    );

    await recordAudit(adb, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'auth.password_reset_requested',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress,
      metadata: { matched: true },
    });

    // Only expose verification preview token in non-production environments for QA/demo
    return {
      delivered: true,
      ...(config.isProduction ? {} : { devVerificationToken: rawToken, expiresAt }),
    };
  }

  async function resetPassword({ token, newPassword, ipAddress = 'unknown' }) {
    const tokenHash = sha256(String(token || '').trim());
    const row = await adb.get(
      `
      SELECT prt.id, prt.user_id, prt.expires_at, prt.used_at, u.email, u.status
      FROM password_reset_tokens prt
      JOIN users u ON u.id = prt.user_id
      WHERE prt.token_hash = ? AND u.deleted_at IS NULL
    `,
      [tokenHash]
    );

    if (!row || row.used_at || new Date(row.expires_at) <= new Date()) {
      return { ok: false, status: 400, message: 'Password reset token is invalid or has expired.' };
    }

    if (row.status === 'inactive') {
      return { ok: false, status: 403, message: 'Account is inactive.' };
    }

    const nowIso = new Date().toISOString();
    const newHash = hashPassword(newPassword);

    await adb.run(
      `UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, status = 'active', updated_at = ? WHERE id = ?`,
      [newHash, nowIso, row.user_id]
    );
    await adb.run(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`, [nowIso, row.id]);
    await adb.run(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [nowIso, row.user_id]);

    await recordAudit(adb, {
      actorUserId: row.user_id,
      actorEmail: row.email,
      action: 'auth.password_reset_completed',
      resourceType: 'user',
      resourceId: row.user_id,
      ipAddress,
    });

    return { ok: true };
  }

  async function changePassword({ userId, currentPassword, newPassword, ipAddress = 'unknown' }) {
    const user = await adb.get(`SELECT id, email, password_hash FROM users WHERE id = ? AND deleted_at IS NULL`, [userId]);
    if (!user) return { ok: false, status: 404, message: 'User not found.' };
    if (!(await verifyPasswordAsync(currentPassword, user.password_hash))) {
      return { ok: false, status: 400, message: 'Current password is incorrect.' };
    }
    const nowIso = new Date().toISOString();
    await adb.run(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, [
      hashPassword(newPassword),
      nowIso,
      userId,
    ]);

    await recordAudit(adb, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'auth.password_changed',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress,
    });

    return { ok: true };
  }

  return {
    hashPassword,
    verifyPassword,
    verifyPasswordAsync,
    getUserAuthContext,
    login,
    validateSession,
    logout,
    requestPasswordReset,
    resetPassword,
    changePassword,
  };
}

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
