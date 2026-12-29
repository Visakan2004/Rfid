import bcrypt from 'bcryptjs';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

const WEAK_PASSWORDS = new Set([
  'admin@1234',
  'password',
  '12345678',
  'changeme',
  'change-this',
]);

export function isStrongBootstrapPassword(password) {
  const s = String(password || '');
  if (s.length < 12) return false;
  if (WEAK_PASSWORDS.has(s.toLowerCase())) return false;
  if (s.toLowerCase().includes('change-this') || s.toLowerCase().includes('example')) return false;
  return true;
}

/**
 * Secure, one-time administrator provisioning for production deployments.
 * - Never overwrites existing users.
 * - Never hardcodes fallback passwords.
 * - Requires ADMIN_BOOTSTRAP_PASSWORD (>= 12 chars) when creating a new admin.
 */
export async function provisionInitialAdmin(db, {
  email = process.env.ADMIN_BOOTSTRAP_EMAIL || 'admin@stylehub.in',
  username = process.env.ADMIN_BOOTSTRAP_USERNAME || 'stylehub_admin',
  fullName = process.env.ADMIN_BOOTSTRAP_NAME || 'StyleHub Administrator',
  password = process.env.ADMIN_BOOTSTRAP_PASSWORD || '',
  bcryptRounds = 10,
  logger = null,
} = {}) {
  const adb = ensureAsyncDb(db);
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedUsername = String(username || '').trim().toLowerCase();

  const existingSuperAdmin = await adb.get(`
    SELECT u.id, u.email, u.username
    FROM users u
    JOIN user_roles ur ON ur.user_id = u.id
    JOIN roles r ON r.id = ur.role_id
    WHERE r.slug IN ('super_admin', 'owner')
      AND u.deleted_at IS NULL
      AND u.status = 'active'
    LIMIT 1
  `);

  const existingByIdentity = await adb.get(
    `
    SELECT id, email, username
    FROM users
    WHERE (LOWER(email) = ? OR LOWER(username) = ?) AND deleted_at IS NULL
    LIMIT 1
  `,
    [normalizedEmail, normalizedUsername]
  );

  // Never overwrite existing users
  if (existingByIdentity) {
    return {
      provisioned: false,
      reason: 'user_already_exists',
      adminExists: Boolean(existingSuperAdmin),
    };
  }

  // If no bootstrap password was supplied, do not fabricate or hardcode one
  if (!password) {
    if (!existingSuperAdmin) {
      logger?.warn('No active super_admin user found. Set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD (min 12 chars) to provision an administrator.');
    }
    return {
      provisioned: false,
      reason: existingSuperAdmin ? 'admin_already_present' : 'bootstrap_password_not_set',
      adminExists: Boolean(existingSuperAdmin),
    };
  }

  if (!isStrongBootstrapPassword(password)) {
    logger?.warn('ADMIN_BOOTSTRAP_PASSWORD rejected: must be at least 12 characters and not a weak/placeholder value.');
    return {
      provisioned: false,
      reason: 'weak_bootstrap_password',
      adminExists: Boolean(existingSuperAdmin),
    };
  }

  const roleRow = await adb.get(`SELECT id FROM roles WHERE slug = 'super_admin' LIMIT 1`);
  if (!roleRow) {
    return {
      provisioned: false,
      reason: 'super_admin_role_missing',
      adminExists: Boolean(existingSuperAdmin),
    };
  }

  const hash = bcrypt.hashSync(password, bcryptRounds);
  let createdId = null;

  await adb.transaction(async (tx) => {
    const insertSql =
      tx.dialect === 'postgres'
        ? `INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
           VALUES (?, ?, ?, ?, 'active', NULL) RETURNING id`
        : `INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
           VALUES (?, ?, ?, ?, 'active', NULL)`;
    const info = await tx.run(insertSql, [normalizedUsername, normalizedEmail, fullName, hash]);
    createdId = Number(info.lastInsertRowid);
    await tx.run(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?) ON CONFLICT DO NOTHING`, [
      createdId,
      roleRow.id,
    ]);
  });

  await recordAudit(adb, {
    actorUserId: createdId,
    actorEmail: normalizedEmail,
    action: 'auth.admin_bootstrapped',
    resourceType: 'user',
    resourceId: createdId,
    metadata: { email: normalizedEmail, username: normalizedUsername },
  });

  logger?.info('One-time administrator account provisioned', { email: normalizedEmail, username: normalizedUsername });
  return {
    provisioned: true,
    userId: createdId,
    email: normalizedEmail,
    username: normalizedUsername,
    adminExists: true,
  };
}
