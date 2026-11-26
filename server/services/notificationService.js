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

export function listNotifications(db, { userId, alertType, isRead, limit = 50, offset = 0 } = {}) {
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
  const items = db.prepare(`
    SELECT * FROM notifications
    WHERE ${where}
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE ${where}`).get(...params).cnt;
  const unreadCount = db.prepare(`
    SELECT COUNT(*) AS cnt FROM notifications
    WHERE (user_id IS NULL OR user_id = ?) AND is_read = 0
  `).get(userId ?? -1).cnt;

  return { items, total, unreadCount };
}

export function markNotificationRead(db, notificationId, userId) {
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = ?
    WHERE id = ? AND (user_id IS NULL OR user_id = ?)
  `).run(nowIso, notificationId, userId);
}

export function markAllNotificationsRead(db, userId) {
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = ?
    WHERE is_read = 0 AND (user_id IS NULL OR user_id = ?)
  `).run(nowIso, userId);
}
