import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

function sanitizeErrorMessage(err) {
  const raw = String(err?.message || err || 'Unknown error');
  return raw.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, 'postgresql://***REDACTED***');
}

function resolveSslConfig(databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') return false;
    const host = parsed.hostname.toLowerCase();
    if ((host === 'localhost' || host === '127.0.0.1') && sslMode !== 'require') {
      return false;
    }
  } catch {
    // fall through to SSL enabled for remote poolers
  }
  return { rejectUnauthorized: false };
}

async function main() {
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    console.error('Connection failed: DATABASE_URL environment variable is not set.');
    process.exitCode = 1;
    return;
  }

  const sslConfig = resolveSslConfig(databaseUrl);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 5000,
    ssl: sslConfig,
  });

  let client = null;
  try {
    client = await pool.connect();
    const result = await client.query('SELECT version(), current_database(), current_user, NOW();');
    const row = result.rows[0] || {};
    const tlsSocket = client.connection?.stream;
    const sslActive = Boolean(tlsSocket && (tlsSocket.encrypted || tlsSocket.authorized !== undefined));

    console.log('Connection status: SUCCESS');
    console.log(`PostgreSQL version: ${row.version || 'unknown'}`);
    console.log(`Database name: ${row.current_database || 'unknown'}`);
    console.log(`Current user: ${row.current_user || 'unknown'}`);
    console.log(`Server time: ${row.now instanceof Date ? row.now.toISOString() : String(row.now || '')}`);
    console.log(`SSL connection: ${sslActive ? 'enabled (TLS)' : sslConfig ? 'configured (TLS)' : 'disabled'}`);
  } catch (err) {
    console.error(`Connection status: FAILED (${sanitizeErrorMessage(err)})`);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

main();
