import { Router } from 'express';
import { withTransaction } from '../db/connection.js';
import { recordAudit } from '../services/auditService.js';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService.js';

export function createSettingsRoutes({ db, authMiddleware }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  // Settings list
  router.get('/settings', authenticate, requirePermission('settings.view'), (req, res) => {
    const canManage = req.auth.user.roleSlugs.includes('super_admin') || req.auth.user.permissions.includes('settings.manage');
    const items = db.prepare(`
      SELECT setting_key, setting_value, value_type, category, description, updated_at
      FROM system_settings
      WHERE is_sensitive = 0 OR ? = 1
      ORDER BY category ASC, setting_key ASC
    `).all(canManage ? 1 : 0);

    res.json({ items });
  });

  router.put('/settings', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const updates = req.body?.settings;
    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'settings object is required.' });
    }

    const updateStmt = db.prepare(`
      UPDATE system_settings
      SET setting_value = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE setting_key = ?
    `);

    const changedKeys = [];
    withTransaction(db, () => {
      for (const [key, value] of Object.entries(updates)) {
        const resUpdate = updateStmt.run(String(value), req.auth.user.id, key);
        if (resUpdate.changes > 0) changedKeys.push(key);
      }
    });

    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'settings.updated',
      resourceType: 'system_settings',
      ipAddress: req.ip,
      metadata: { changedKeys },
    });

    return res.json({ ok: true, changedKeys });
  });

  // Data Retention Purge
  router.post('/settings/retention-cleanup', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const rawDays = Number(
      db.prepare(`SELECT setting_value FROM system_settings WHERE setting_key = 'retention_raw_events_days'`).get()?.setting_value || 180
    );
    const cutoff = new Date(Date.now() - rawDays * 24 * 60 * 60 * 1000).toISOString();
    const info = db.prepare(`DELETE FROM rfid_events WHERE event_timestamp < ?`).run(cutoff);

    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'settings.retention_cleanup',
      resourceType: 'rfid_events',
      ipAddress: req.ip,
      metadata: { retentionDays: rawDays, deletedEvents: info.changes },
    });

    res.json({ ok: true, deletedEvents: info.changes, cutoff });
  });

  // Profile Preferences
  router.put('/profile', authenticate, verifyCsrf, (req, res) => {
    const { full_name, preferences } = req.body || {};
    const existing = db.prepare('SELECT full_name, preferences_json FROM users WHERE id = ?').get(req.auth.user.id);
    const nextPrefs = preferences ? JSON.stringify(preferences) : existing.preferences_json;

    db.prepare(`
      UPDATE users
      SET full_name = COALESCE(?, full_name),
          preferences_json = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(full_name ? String(full_name).trim() : null, nextPrefs, req.auth.user.id);

    res.json({ ok: true });
  });

  // Notifications
  router.get('/notifications', authenticate, (req, res) => {
    const data = listNotifications(db, {
      userId: req.auth.user.id,
      alertType: req.query.alertType,
      isRead: req.query.isRead,
      limit: Math.min(100, Number(req.query.limit || 40)),
      offset: Number(req.query.offset || 0),
    });
    res.json(data);
  });

  router.post('/notifications/:id/read', authenticate, verifyCsrf, (req, res) => {
    markNotificationRead(db, Number(req.params.id), req.auth.user.id);
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', authenticate, verifyCsrf, (req, res) => {
    markAllNotificationsRead(db, req.auth.user.id);
    res.json({ ok: true });
  });

  // Global Search across products, tags, readers, zones
  router.get('/search', authenticate, (req, res) => {
    const qRaw = String(req.query.q || '').trim();
    if (qRaw.length < 2) {
      return res.json({ products: [], readers: [], zones: [], tags: [] });
    }
    const q = `%${qRaw}%`;

    const products = db.prepare(`
      SELECT p.id, p.sku, p.name, p.department, p.subcategory, p.size, p.color,
             p.dress_type, p.dress_size, p.dress_color, p.image_url,
             c.name AS category_name, 'product' AS kind
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      WHERE p.deleted_at IS NULL
        AND (p.name LIKE ? OR p.sku LIKE ? OR p.subcategory LIKE ? OR p.dress_type LIKE ?
             OR p.color LIKE ? OR p.dress_color LIKE ? OR p.brand LIKE ? OR c.name LIKE ?)
      LIMIT 8
    `).all(q, q, q, q, q, q, q, q);

    const readers = db.prepare(`
      SELECT id, reader_code, name, status, 'reader' AS kind
      FROM rfid_readers WHERE deleted_at IS NULL AND (reader_code LIKE ? OR name LIKE ?)
      LIMIT 6
    `).all(q, q);

    const zones = db.prepare(`
      SELECT z.id, z.code, z.name, s.name AS store_name, 'zone' AS kind
      FROM store_zones z JOIN stores s ON s.id = z.store_id
      WHERE z.deleted_at IS NULL AND (z.name LIKE ? OR z.code LIKE ?)
      LIMIT 6
    `).all(q, q);

    const tags = db.prepare(`
      SELECT id, epc, status, 'tag' AS kind
      FROM rfid_tags WHERE epc LIKE ?
      LIMIT 6
    `).all(q);

    return res.json({ products, readers, zones, tags });
  });

  return router;
}
