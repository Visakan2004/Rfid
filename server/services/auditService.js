import { ensureAsyncDb } from '../db/connection.js';

export async function recordAudit(db, {
  actorUserId = null,
  actorEmail = null,
  action,
  resourceType,
  resourceId = null,
  ipAddress = null,
  metadata = {},
}) {
  const adb = ensureAsyncDb(db);
  await adb.run(
    `
    INSERT INTO audit_logs (actor_user_id, actor_email, action, resource_type, resource_id, ip_address, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `,
    [
      actorUserId,
      actorEmail,
      action,
      resourceType,
      resourceId !== null && resourceId !== undefined ? String(resourceId) : null,
      ipAddress,
      JSON.stringify(metadata ?? {}),
    ]
  );
}
