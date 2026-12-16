import { Router } from 'express';
import { z } from 'zod';
import { ensureAsyncDb } from '../db/connection.js';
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
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  // Users Management
  router.get('/users', authenticate, requirePermission('admin.users'), async (req, res, next) => {
    try {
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
        clauses.push(`(u.username ${likeOp} ? OR u.email ${likeOp} ? OR u.full_name ${likeOp} ?)`);
        params.push(q, q, q);
      }

      const users = await adb.all(
        `
        SELECT u.id, u.username, u.email, u.full_name, u.status, u.assigned_store_id,
               u.last_login_at, u.created_at, s.name AS assigned_store_name,
               r.id AS role_id, r.name AS role_name, r.slug AS role_slug
        FROM users u
        LEFT JOIN stores s ON s.id = u.assigned_store_id
        LEFT JOIN user_roles ur ON ur.user_id = u.id
        LEFT JOIN roles r ON r.id = ur.role_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY u.id ASC
      `,
        params
      );

      res.json({ items: users });
    } catch (err) {
      next(err);
    }
  });

  router.post('/users', authenticate, verifyCsrf, requirePermission('admin.users'), async (req, res, next) => {
    try {
      const data = createUserSchema.parse(req.body);
      const dup = await adb.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)', [
        data.email,
        data.username,
      ]);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Email or username already exists.' });

      const userId = await adb.transaction(async (tx) => {
        const insertSql =
          tx.dialect === 'postgres'
            ? `INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
               VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
            : `INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
               VALUES (?, ?, ?, ?, ?, ?)`;
        const info = await tx.run(insertSql, [
          data.username,
          data.email.toLowerCase(),
          data.full_name,
          authService.hashPassword(data.password),
          data.status,
          data.assigned_store_id ?? null,
        ]);
        const id = Number(info.lastInsertRowid);
        await tx.run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [id, data.role_id]);
        return id;
      });

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'user.created',
        resourceType: 'user',
        resourceId: userId,
        ipAddress: req.ip,
        metadata: { email: data.email, role_id: data.role_id },
      });

      return res.status(201).json({ user: await authService.getUserAuthContext(userId) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/users/:id', authenticate, verifyCsrf, requirePermission('admin.users'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get('SELECT id, email, status, assigned_store_id FROM users WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });

      const data = updateUserSchema.parse(req.body);
      if (id === req.auth.user.id && data.status && data.status !== 'active') {
        return res.status(400).json({ error: 'SELF_MODIFICATION_BLOCKED', message: 'You cannot deactivate or lock your own active session account.' });
      }
      const nowIso = new Date().toISOString();
      await adb.transaction(async (tx) => {
        await tx.run(
          `
          UPDATE users
          SET full_name = COALESCE(?, full_name),
              status = COALESCE(?, status),
              assigned_store_id = ?,
              failed_login_attempts = CASE WHEN ? = 'active' THEN 0 ELSE failed_login_attempts END,
              locked_until = CASE WHEN ? = 'active' THEN NULL ELSE locked_until END,
              updated_at = ?
          WHERE id = ?
        `,
          [
            data.full_name ?? null,
            data.status ?? null,
            data.assigned_store_id !== undefined ? data.assigned_store_id : existing.assigned_store_id,
            data.status ?? null,
            data.status ?? null,
            nowIso,
            id,
          ]
        );

        if (data.role_id) {
          await tx.run('DELETE FROM user_roles WHERE user_id = ?', [id]);
          await tx.run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [id, data.role_id]);
        }
      });

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'user.updated',
        resourceType: 'user',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      return res.json({ user: await authService.getUserAuthContext(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/users/:id/reset-password', authenticate, verifyCsrf, requirePermission('admin.users'), async (req, res, next) => {
    try {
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
      const user = await adb.get('SELECT id, email FROM users WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });

      const nowIso = new Date().toISOString();
      await adb.run(
        `UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, status = 'active', updated_at = ? WHERE id = ?`,
        [authService.hashPassword(newPassword), nowIso, id]
      );
      await adb.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso, id]);

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'user.password_reset_by_admin',
        resourceType: 'user',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { targetEmail: user.email },
      });

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // Roles & Permissions
  router.get('/roles', authenticate, requirePermission('admin.roles'), async (req, res, next) => {
    try {
      const roles = await adb.all('SELECT * FROM roles ORDER BY id ASC');
      const permissions = await adb.all('SELECT * FROM permissions ORDER BY module ASC, id ASC');
      const mappings = await adb.all('SELECT role_id, permission_id FROM role_permissions');
      const userCounts = await adb.all('SELECT role_id, COUNT(*) AS cnt FROM user_roles GROUP BY role_id');
      const countByRole = new Map(userCounts.map((r) => [r.role_id, Number(r.cnt)]));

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
        userCount: countByRole.get(r.id) ?? 0,
      }));

      res.json({ roles: byRole, permissions });
    } catch (err) {
      next(err);
    }
  });

  router.put('/roles/:id/permissions', authenticate, verifyCsrf, requirePermission('admin.roles'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const role = await adb.get('SELECT * FROM roles WHERE id = ?', [id]);
      if (!role) return res.status(404).json({ error: 'NOT_FOUND', message: 'Role not found.' });
      if (role.slug === 'super_admin') {
        return res.status(400).json({ error: 'PROTECTED_ROLE', message: 'Super Admin permissions cannot be restricted.' });
      }

      const permissionIds = Array.isArray(req.body?.permissionIds) ? req.body.permissionIds.map(Number) : [];
      await adb.transaction(async (tx) => {
        await tx.run('DELETE FROM role_permissions WHERE role_id = ?', [id]);
        for (const pid of permissionIds) {
          if (Number.isFinite(pid)) {
            await tx.run('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [id, pid]);
          }
        }
      });

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'role.permissions_updated',
        resourceType: 'role',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { role: role.slug, permissionCount: permissionIds.length },
      });

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // Audit Logs (immutable, read-only)
  router.get('/audit-logs', authenticate, requirePermission('admin.audit'), async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 30)));
      const offset = (page - 1) * pageSize;
      const action = String(req.query.action || '').trim();
      const search = String(req.query.search || '').trim();

      const clauses = ['1=1'];
      const params = [];
      if (action) {
        clauses.push(`action ${likeOp} ?`);
        params.push(`${action}%`);
      }
      if (search) {
        const q = `%${search}%`;
        clauses.push(`(actor_email ${likeOp} ? OR action ${likeOp} ? OR resource_type ${likeOp} ? OR metadata_json ${likeOp} ?)`);
        params.push(q, q, q, q);
      }

      const where = clauses.join(' AND ');
      const totalRow = await adb.get(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE ${where}`, params);
      const total = Number(totalRow?.cnt ?? 0);
      const items = await adb.all(
        `SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset]
      );

      res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
    } catch (err) {
      next(err);
    }
  });

  // Database Backups (Authorized Administrators only)
  router.get('/backups', authenticate, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      if (!backupService) return res.json({ items: [] });
      return res.json({ items: await backupService.listBackups(req.query.limit) });
    } catch (err) {
      return next(err);
    }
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
