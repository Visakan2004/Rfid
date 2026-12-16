import { Router } from 'express';
import { z } from 'zod';
import { withTransaction } from '../db/connection.js';
import { recordAudit } from '../services/auditService.js';

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(60),
  email: z.string().trim().email(),
  full_name: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(128),
  status: z.enum(['active', 'inactive']).default('active'),
  assigned_store_id: z.coerce.number().int().positive().nullable().optional(),
  role_id: z.coerce.number().int().positive(),
});

const updateUserSchema = z.object({
  full_name: z.string().trim().min(2).max(120).optional(),
  status: z.enum(['active', 'inactive', 'locked']).optional(),
  assigned_store_id: z.coerce.number().int().positive().nullable().optional(),
  role_id: z.coerce.number().int().positive().optional(),
});

export function createAdminRoutes({ db, authService, authMiddleware, backupService = null }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  // Users Management
  router.get('/users', authenticate, requirePermission('admin.users'), (req, res) => {
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim();
    const clauses = ['u.deleted_at IS NULL'];
    const params = [];

    if (status) {
      clauses.push('u.status = ?');
      params.push(status);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(u.username LIKE ? OR u.email LIKE ? OR u.full_name LIKE ?)');
      params.push(q, q, q);
    }

    const users = db.prepare(`
      SELECT u.id, u.username, u.email, u.full_name, u.status, u.assigned_store_id,
             u.last_login_at, u.created_at, s.name AS assigned_store_name,
             r.id AS role_id, r.name AS role_name, r.slug AS role_slug
      FROM users u
      LEFT JOIN stores s ON s.id = u.assigned_store_id
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY u.id ASC
    `).all(...params);

    res.json({ items: users });
  });

  router.post('/users', authenticate, verifyCsrf, requirePermission('admin.users'), (req, res, next) => {
    try {
      const data = createUserSchema.parse(req.body);
      const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)').get(data.email, data.username);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Email or username already exists.' });

      const userId = withTransaction(db, () => {
        const info = db.prepare(`
          INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          data.username,
          data.email.toLowerCase(),
          data.full_name,
          authService.hashPassword(data.password),
          data.status,
          data.assigned_store_id ?? null
        );
        const id = Number(info.lastInsertRowid);
        db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(id, data.role_id);
        return id;
      });

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'user.created',
        resourceType: 'user',
        resourceId: userId,
        ipAddress: req.ip,
        metadata: { email: data.email, role_id: data.role_id },
      });

      return res.status(201).json({ user: authService.getUserAuthContext(userId) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/users/:id', authenticate, verifyCsrf, requirePermission('admin.users'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT id, email, status, assigned_store_id FROM users WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });

      const data = updateUserSchema.parse(req.body);
      if (id === req.auth.user.id && data.status && data.status !== 'active') {
        return res.status(400).json({ error: 'SELF_MODIFICATION_BLOCKED', message: 'You cannot deactivate or lock your own active session account.' });
      }
      withTransaction(db, () => {
        db.prepare(`
          UPDATE users
          SET full_name = COALESCE(?, full_name),
              status = COALESCE(?, status),
              assigned_store_id = ?,
              failed_login_attempts = CASE WHEN ? = 'active' THEN 0 ELSE failed_login_attempts END,
              locked_until = CASE WHEN ? = 'active' THEN NULL ELSE locked_until END,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?
        `).run(
          data.full_name ?? null,
          data.status ?? null,
          data.assigned_store_id !== undefined ? data.assigned_store_id : existing.assigned_store_id,
          data.status ?? null,
          data.status ?? null,
          id
        );

        if (data.role_id) {
          db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(id);
          db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(id, data.role_id);
        }
      });

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'user.updated',
        resourceType: 'user',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      return res.json({ user: authService.getUserAuthContext(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/users/:id/reset-password', authenticate, verifyCsrf, requirePermission('admin.users'), (req, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '');
    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Password must be at least 8 characters and include uppercase, lowercase, and numeric characters.',
      });
    }
    const user = db.prepare('SELECT id, email FROM users WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });

    const nowIso = new Date().toISOString();
    db.prepare(`UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, status = 'active', updated_at = ? WHERE id = ?`).run(
      authService.hashPassword(newPassword),
      nowIso,
      id
    );
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, id);

    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'user.password_reset_by_admin',
      resourceType: 'user',
      resourceId: id,
      ipAddress: req.ip,
      metadata: { targetEmail: user.email },
    });

    return res.json({ ok: true });
  });

  // Roles & Permissions
  router.get('/roles', authenticate, requirePermission('admin.roles'), (req, res) => {
    const roles = db.prepare('SELECT * FROM roles ORDER BY id ASC').all();
    const permissions = db.prepare('SELECT * FROM permissions ORDER BY module ASC, id ASC').all();
    const mappings = db.prepare('SELECT role_id, permission_id FROM role_permissions').all();

    const ROLE_DISPLAY = {
      super_admin: 'Owner',
      store_manager: 'Administrator',
      analyst: 'Analyst',
      staff: 'Operator',
    };
    const byRole = roles.map((r) => ({
      ...r,
      displayName: ROLE_DISPLAY[r.slug] || r.name,
      permissionIds: mappings.filter((m) => m.role_id === r.id).map((m) => m.permission_id),
      userCount: db.prepare('SELECT COUNT(*) AS cnt FROM user_roles WHERE role_id = ?').get(r.id).cnt,
    }));

    res.json({ roles: byRole, permissions });
  });

  router.put('/roles/:id/permissions', authenticate, verifyCsrf, requirePermission('admin.roles'), (req, res) => {
    const id = Number(req.params.id);
    const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
    if (!role) return res.status(404).json({ error: 'NOT_FOUND', message: 'Role not found.' });
    if (role.slug === 'super_admin') {
      return res.status(400).json({ error: 'PROTECTED_ROLE', message: 'Super Admin permissions cannot be restricted.' });
    }

    const permissionIds = Array.isArray(req.body?.permissionIds) ? req.body.permissionIds.map(Number) : [];
    withTransaction(db, () => {
      db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
      for (const pid of permissionIds) {
        if (Number.isFinite(pid)) ins.run(id, pid);
      }
    });

    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'role.permissions_updated',
      resourceType: 'role',
      resourceId: id,
      ipAddress: req.ip,
      metadata: { role: role.slug, permissionCount: permissionIds.length },
    });

    return res.json({ ok: true });
  });

  // Audit Logs (immutable, read-only)
  router.get('/audit-logs', authenticate, requirePermission('admin.audit'), (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 30)));
    const offset = (page - 1) * pageSize;
    const action = String(req.query.action || '').trim();
    const search = String(req.query.search || '').trim();

    const clauses = ['1=1'];
    const params = [];
    if (action) {
      clauses.push('action LIKE ?');
      params.push(`${action}%`);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(actor_email LIKE ? OR action LIKE ? OR resource_type LIKE ? OR metadata_json LIKE ?)');
      params.push(q, q, q, q);
    }

    const where = clauses.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE ${where}`).get(...params).cnt;
    const items = db.prepare(`
      SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset);

    res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  // Database Backups (Authorized Administrators only)
  router.get('/backups', authenticate, requirePermission('settings.manage'), (req, res) => {
    if (!backupService) return res.json({ items: [] });
    return res.json({ items: backupService.listBackups(req.query.limit) });
  });

  router.post('/backups', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      if (!backupService) {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Backup service is unavailable.' });
      }
      const backup = await backupService.createBackup({
        actorUser: req.auth.user,
        triggerType: 'manual',
        ipAddress: req.ip,
      });
      return res.status(201).json({ backup });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/backups/:id/download', authenticate, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      if (!backupService) {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Backup service is unavailable.' });
      }
      const { record, buffer, contentType } = await backupService.downloadBackup(req.params.id);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${record.file_name}"`);
      return res.send(buffer);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/backups/:id/restore-validate', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      if (!backupService) {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Backup service is unavailable.' });
      }
      const result = await backupService.validateRestore(req.params.id, {
        actorUser: req.auth.user,
        ipAddress: req.ip,
      });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
