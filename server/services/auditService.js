export function recordAudit(db, {
  actorUserId = null,
  actorEmail = null,
  action,
  resourceType,
  resourceId = null,
  ipAddress = null,
  metadata = {},
}) {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (actor_user_id, actor_email, action, resource_type, resource_id, ip_address, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    actorUserId,
    actorEmail,
    action,
    resourceType,
    resourceId !== null && resourceId !== undefined ? String(resourceId) : null,
    ipAddress,
    JSON.stringify(metadata ?? {})
  );
}
