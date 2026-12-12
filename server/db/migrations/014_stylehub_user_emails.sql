-- 014_stylehub_user_emails.sql
-- Ensures existing deployed/Render databases migrate demo user emails to @stylehub.in.

UPDATE users
SET email = 'admin@stylehub.in',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE email = 'admin@retailpulse.io'
  AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@stylehub.in');

UPDATE users
SET email = 'manager@stylehub.in',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE email = 'manager@retailpulse.io'
  AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'manager@stylehub.in');

UPDATE users
SET email = 'analyst@stylehub.in',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE email = 'analyst@retailpulse.io'
  AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'analyst@stylehub.in');

UPDATE users
SET email = 'staff@stylehub.in',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE email = 'staff@retailpulse.io'
  AND NOT EXISTS (SELECT 1 FROM users WHERE email = 'staff@stylehub.in');
