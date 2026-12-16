import 'dotenv/config';
import dns from 'node:dns/promises';
import net from 'node:net';
import pg from 'pg';
import { resolvePostgresSslConfig } from '../server/db/connection.js';

const { Pool } = pg;

function sanitize(msg) {
  return String(msg || 'Unknown error').replace(/postgres(?:ql)?:\/\/[^\s]+/gi, 'postgresql://***REDACTED***');
}

function testTcp(host, port, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port, family: 4 });
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      const ms = Date.now() - start;
      socket.destroy();
      resolve({ ok: true, latencyMs: ms });
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`TCP connection timed out after ${timeoutMs}ms`));
    });
    socket.on('error', (err) => {
      socket.destroy();
      reject(err);
    });
  });
}

async function main() {
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    console.error('DIAGNOSTIC FAILED: DATABASE_URL is not set.');
    process.exitCode = 1;
    return;
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    console.error('DIAGNOSTIC FAILED: DATABASE_URL is not a valid URL.');
    process.exitCode = 1;
    return;
  }

  const host = parsed.hostname;
  const port = Number(parsed.port || 5432);
  const dbName = (parsed.pathname || '/postgres').replace(/^\//, '') || 'postgres';
  const username = decodeURIComponent(parsed.username || '');
  const isSessionPooler = host.includes('pooler.supabase.com') && port === 5432;
  const hasProjectRefUser = /^postgres\.[a-z0-9]+$/i.test(username);

  console.log('=== PostgreSQL Connection Diagnostic ===');
  console.log(`Host: ${host}`);
  console.log(`Port: ${port}`);
  console.log(`Database: ${dbName}`);
  console.log(`Username format valid (postgres.<ref>): ${hasProjectRefUser}`);
  console.log(`Supabase Session Pooler host+port: ${isSessionPooler}`);

  // 1. DNS Resolution
  try {
    const aRecords = await dns.resolve4(host).catch(() => []);
    const aaaaRecords = await dns.resolve6(host).catch(() => []);
    console.log(`1. DNS Resolution: PASS (IPv4=${aRecords.length}, IPv6=${aaaaRecords.length})`);
  } catch (err) {
    console.log(`1. DNS Resolution: FAIL (${sanitize(err.message)})`);
  }

  // 2. TCP Connectivity
  try {
    const tcp = await testTcp(host, port, 10000);
    console.log(`2. TCP Connectivity (port ${port}): PASS (${tcp.latencyMs}ms)`);
  } catch (err) {
    console.log(`2. TCP Connectivity (port ${port}): FAIL (${sanitize(err.message)})`);
    process.exitCode = 1;
    return;
  }

  // 3-6. SSL, Auth, SELECT 1, Pool Health
  const sslConfig = resolvePostgresSslConfig(databaseUrl);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    connectionTimeoutMillis: 30000,
    idleTimeoutMillis: 30000,
    ssl: sslConfig,
  });

  let client = null;
  try {
    const t0 = Date.now();
    client = await pool.connect();
    const connectMs = Date.now() - t0;
    const tlsStream = client.connection?.stream;
    const sslActive = Boolean(tlsStream && (tlsStream.encrypted || tlsStream.authorized !== undefined));
    console.log(`3. PostgreSQL SSL Connectivity: ${sslActive ? 'PASS' : 'WARN (non-TLS)'} (${connectMs}ms)`);
    console.log(`4. PostgreSQL Authentication: PASS (user=${username})`);

    const res = await client.query('SELECT 1 AS ok, current_database() AS db');
    console.log(`5. SELECT 1 Query: PASS (ok=${res.rows[0]?.ok}, db=${res.rows[0]?.db})`);

    client.release();
    client = null;

    const poolRes = await pool.query('SELECT NOW() AS now');
    console.log(`6. Connection Pool Health: PASS (total=${pool.totalCount}, idle=${pool.idleCount}, waiting=${pool.waitingCount}, serverTime=${poolRes.rows[0]?.now?.toISOString?.() || 'ok'})`);
  } catch (err) {
    console.log(`3-6. PostgreSQL Pool/SSL/Auth: FAIL (${sanitize(err.message)})`);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

main();
