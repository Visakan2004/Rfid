import { Router } from 'express';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from '../services/auditService.js';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService.js';

export function createSettingsRoutes({ db, authMiddleware }) {
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  // Settings list
  router.get('/settings', authenticate, requirePermission('settings.view'), async (req, res, next) => {
    try {
      const canManage = req.auth.user.roleSlugs.includes('super_admin') || req.auth.user.permissions.includes('settings.manage');
      const items = await adb.all(
        `
        SELECT setting_key, setting_value, value_type, category, description, updated_at
        FROM system_settings
        WHERE is_sensitive = 0 OR ? = 1
        ORDER BY category ASC, setting_key ASC
      `,
        [canManage ? 1 : 0]
      );

      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.put('/settings', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const updates = req.body?.settings;
      if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'settings object is required.' });
      }

      const nowIso = new Date().toISOString();
      const changedKeys = [];
      await adb.transaction(async (tx) => {
        for (const [key, value] of Object.entries(updates)) {
          const resUpdate = await tx.run(
            `
            UPDATE system_settings
            SET setting_value = ?, updated_by = ?, updated_at = ?
            WHERE setting_key = ?
          `,
            [String(value), req.auth.user.id, nowIso, key]
          );
          if (resUpdate.changes > 0) changedKeys.push(key);
        }
      });

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'settings.updated',
        resourceType: 'system_settings',
        ipAddress: req.ip,
        metadata: { changedKeys },
      });

      return res.json({ ok: true, changedKeys });
    } catch (err) {
      return next(err);
    }
  });

  // Data Retention Purge
  router.post('/settings/retention-cleanup', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const row = await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'retention_raw_events_days'`);
      const rawDays = Number(row?.setting_value || 180);
      const cutoff = new Date(Date.now() - rawDays * 24 * 60 * 60 * 1000).toISOString();
      const info = await adb.run(`DELETE FROM rfid_events WHERE event_timestamp < ?`, [cutoff]);

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'settings.retention_cleanup',
        resourceType: 'rfid_events',
        ipAddress: req.ip,
        metadata: { retentionDays: rawDays, deletedEvents: info.changes },
      });

      res.json({ ok: true, deletedEvents: info.changes, cutoff });
    } catch (err) {
      next(err);
    }
  });

  // Profile Preferences
  router.put('/profile', authenticate, verifyCsrf, async (req, res, next) => {
    try {
      const { full_name, preferences } = req.body || {};
      const existing = await adb.get('SELECT full_name, preferences_json FROM users WHERE id = ?', [req.auth.user.id]);
      const nextPrefs = preferences ? JSON.stringify(preferences) : existing.preferences_json;

      await adb.run(
        `
        UPDATE users
        SET full_name = COALESCE(?, full_name),
            preferences_json = ?,
            updated_at = ?
        WHERE id = ?
      `,
        [full_name ? String(full_name).trim() : null, nextPrefs, new Date().toISOString(), req.auth.user.id]
      );

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Notifications
  router.get('/notifications', authenticate, async (req, res, next) => {
    try {
      const data = await listNotifications(adb, {
        userId: req.auth.user.id,
        alertType: req.query.alertType,
        isRead: req.query.isRead,
        limit: Math.min(100, Number(req.query.limit || 40)),
        offset: Number(req.query.offset || 0),
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/read', authenticate, verifyCsrf, async (req, res, next) => {
    try {
      await markNotificationRead(adb, Number(req.params.id), req.auth.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/read-all', authenticate, verifyCsrf, async (req, res, next) => {
    try {
      await markAllNotificationsRead(adb, req.auth.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Global Search across products, tags, readers, zones
  router.get('/search', authenticate, async (req, res, next) => {
    try {
      const qRaw = String(req.query.q || '').trim();
      if (qRaw.length < 2) {
        return res.json({ products: [], readers: [], zones: [], tags: [] });
      }
      const q = `%${qRaw}%`;

      const products = await adb.all(
        `
        SELECT p.id, p.sku, p.name, p.department, p.subcategory, p.size, p.color,
               p.dress_type, p.dress_size, p.dress_color, p.image_url,
               c.name AS category_name, 'product' AS kind
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        WHERE p.deleted_at IS NULL
          AND (p.name ${likeOp} ? OR p.sku ${likeOp} ? OR p.subcategory ${likeOp} ? OR p.dress_type ${likeOp} ?
               OR p.color ${likeOp} ? OR p.dress_color ${likeOp} ? OR p.brand ${likeOp} ? OR c.name ${likeOp} ?)
        LIMIT 8
      `,
        [q, q, q, q, q, q, q, q]
      );

      const readers = await adb.all(
        `
        SELECT id, reader_code, name, status, 'reader' AS kind
        FROM rfid_readers WHERE deleted_at IS NULL AND (reader_code ${likeOp} ? OR name ${likeOp} ?)
        LIMIT 6
      `,
        [q, q]
      );

      const zones = await adb.all(
        `
        SELECT z.id, z.code, z.name, s.name AS store_name, 'zone' AS kind
        FROM store_zones z JOIN stores s ON s.id = z.store_id
        WHERE z.deleted_at IS NULL AND (z.name ${likeOp} ? OR z.code ${likeOp} ?)
        LIMIT 6
      `,
        [q, q]
      );

      const tags = await adb.all(
        `
        SELECT id, epc, status, 'tag' AS kind
        FROM rfid_tags WHERE epc ${likeOp} ?
        LIMIT 6
      `,
        [q]
      );

      return res.json({ products, readers, zones, tags });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
