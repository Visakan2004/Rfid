import { ensureAsyncDb } from '../db/connection.js';

export async function getNotificationSettingsAsync(db) {
  const adb = ensureAsyncDb(db);
  const rows = await adb.all(`
    SELECT setting_key, setting_value
    FROM system_settings
    WHERE setting_key IN ('alerts_enabled', 'alert_reader_offline', 'alert_unusual_volume')
  `);
  const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    alertsEnabled: map.alerts_enabled !== 'false',
    alertReaderOffline: map.alert_reader_offline !== 'false',
    alertUnusualVolume: map.alert_unusual_volume !== 'false',
  };
}

export async function createNotificationAsync(db, {
  userId = null,
  alertType,
  severity = 'info',
  title,
  message,
  resourceType = null,
  resourceId = null,
}) {
  const adb = ensureAsyncDb(db);
  const insertSql = `
    INSERT INTO notifications (user_id, alert_type, severity, title, message, resource_type, resource_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
  `;
  const info = await adb.run(insertSql, [
    userId,
    alertType,
    severity,
    title,
    message,
    resourceType,
    resourceId !== null ? String(resourceId) : null,
  ]);
  return adb.get('SELECT * FROM notifications WHERE id = ?', [Number(info.lastInsertRowid)]);
}

export function getNotificationSettings(db) {
  const rows = db.prepare(`
    SELECT setting_key, setting_value
    FROM system_settings
    WHERE setting_key IN ('alerts_enabled', 'alert_reader_offline', 'alert_unusual_volume')
  `).all();
  const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    alertsEnabled: map.alerts_enabled !== 'false',
    alertReaderOffline: map.alert_reader_offline !== 'false',
    alertUnusualVolume: map.alert_unusual_volume !== 'false',
  };
}

export function createNotification(db, {
  userId = null,
  alertType,
  severity = 'info',
  title,
  message,
  resourceType = null,
  resourceId = null,
}) {
  const info = db.prepare(`
    INSERT INTO notifications (user_id, alert_type, severity, title, message, resource_type, resource_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, alertType, severity, title, message, resourceType, resourceId !== null ? String(resourceId) : null);

  return db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(info.lastInsertRowid));
}

export async function listNotifications(db, { userId, alertType, isRead, limit = 50, offset = 0 } = {}) {
  const adb = ensureAsyncDb(db);
  const clauses = ['(user_id IS NULL OR user_id = ?)'];
  const params = [userId ?? -1];

  if (alertType) {
    clauses.push('alert_type = ?');
    params.push(alertType);
  }
  if (isRead !== undefined && isRead !== null && isRead !== '') {
    clauses.push('is_read = ?');
    params.push(isRead === 'true' || isRead === true || isRead === 1 ? 1 : 0);
  }

  const where = clauses.join(' AND ');
  const items = await adb.all(
    `
    SELECT * FROM notifications
    WHERE ${where}
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `,
    [...params, limit, offset]
  );

  const totalRow = await adb.get(`SELECT COUNT(*) AS cnt FROM notifications WHERE ${where}`, params);
  const unreadRow = await adb.get(
    `
    SELECT COUNT(*) AS cnt FROM notifications
    WHERE (user_id IS NULL OR user_id = ?) AND is_read = 0
  `,
    [userId ?? -1]
  );

  return {
    items,
    total: Number(totalRow?.cnt ?? 0),
    unreadCount: Number(unreadRow?.cnt ?? 0),
  };
}

export async function markNotificationRead(db, notificationId, userId) {
  const adb = ensureAsyncDb(db);
  const nowIso = new Date().toISOString();
  await adb.run(
    `
    UPDATE notifications
    SET is_read = 1, read_at = ?
    WHERE id = ? AND (user_id IS NULL OR user_id = ?)
  `,
    [nowIso, notificationId, userId]
  );
}

export async function markAllNotificationsRead(db, userId) {
  const adb = ensureAsyncDb(db);
  const nowIso = new Date().toISOString();
  await adb.run(
    `
    UPDATE notifications
    SET is_read = 1, read_at = ?
    WHERE is_read = 0 AND (user_id IS NULL OR user_id = ?)
  `,
    [nowIso, userId]
  );
}
