import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PG_RESERVED = new Set([
  'all', 'analyse', 'analyze', 'and', 'any', 'array', 'as', 'asc', 'asymmetric',
  'both', 'case', 'cast', 'check', 'collate', 'column', 'constraint', 'create',
  'current_catalog', 'current_date', 'current_role', 'current_time',
  'current_timestamp', 'current_user', 'default', 'deferrable', 'desc',
  'distinct', 'do', 'else', 'end', 'except', 'false', 'fetch', 'for',
  'foreign', 'from', 'grant', 'group', 'having', 'in', 'initially', 'intersect',
  'into', 'leading', 'limit', 'localtime', 'localtimestamp', 'not', 'null',
  'offset', 'on', 'only', 'or', 'order', 'placing', 'primary', 'references',
  'returning', 'select', 'session_user', 'some', 'symmetric', 'table', 'then',
  'to', 'trailing', 'true', 'union', 'unique', 'user', 'using', 'variadic',
  'when', 'where', 'window', 'with',
]);

function extractBalanced(sql, startIdx) {
  let depth = 0;
  let inSingle = false;
  for (let i = startIdx; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') inSingle = !inSingle;
    if (inSingle) continue;
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return sql.slice(startIdx + 1, i);
    }
  }
  return '';
}

function validateOffline() {
  const schemaPath = path.resolve('server/db/migrations_pg/001_initial_schema.sql');
  const rollbackPath = path.resolve('server/db/migrations_pg/001_rollback.sql');
  const sqlitePath = path.resolve('data/rfid_analytics.sqlite');

  if (!fs.existsSync(schemaPath)) throw new Error(`Missing ${schemaPath}`);
  if (!fs.existsSync(rollbackPath)) throw new Error(`Missing ${rollbackPath}`);

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const rollbackSql = fs.readFileSync(rollbackPath, 'utf8');

  const sqliteDb = new DatabaseSync(sqlitePath, { readOnly: true });
  const sqliteTables = sqliteDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map(r => r.name);
  const sqliteExplicitIdx = sqliteDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
    .all()
    .map(r => r.name);

  let totalCols = 0;
  let totalFks = 0;
  let totalIdx = 0;
  const reservedHits = [];

  for (const t of sqliteTables) {
    const cols = sqliteDb.prepare(`PRAGMA table_info("${t}")`).all();
    const fks = sqliteDb.prepare(`PRAGMA foreign_key_list("${t}")`).all();
    const idxs = sqliteDb.prepare(`PRAGMA index_list("${t}")`).all().filter(i => i.origin !== 'pk');
    totalCols += cols.length;
    totalFks += fks.length;
    totalIdx += idxs.length;

    if (PG_RESERVED.has(t.toLowerCase())) reservedHits.push(`table:${t}`);
    for (const c of cols) {
      if (PG_RESERVED.has(c.name.toLowerCase())) reservedHits.push(`column:${t}.${c.name}`);
    }
  }
  sqliteDb.close();

  const createdTables = [...schemaSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+"?([a-zA-Z0-9_]+)"?\s*\(/g)].map(m => m[1]);
  const createdSet = new Set(createdTables);
  const missingInSchema = sqliteTables.filter(t => !createdSet.has(t));

  const droppedTables = new Set([...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+"?([a-zA-Z0-9_]+)"?/g)].map(m => m[1]));
  const missingInRollback = sqliteTables.filter(t => !droppedTables.has(t));

  const createdIndexes = new Set([...schemaSql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS\s+"?([a-zA-Z0-9_]+)"?/g)].map(m => m[1]));
  const missingIndexes = sqliteExplicitIdx.filter(i => !createdIndexes.has(i));

  const forbiddenSqlite = ['AUTOINCREMENT', 'PRAGMA ', 'datetime(', 'strftime(', 'INSERT OR '];
  const leftoverSqlite = forbiddenSqlite.filter(tok => schemaSql.toUpperCase().includes(tok.toUpperCase()));

  // Verify topological order (every FK target is created before or is self)
  const seenTables = new Set();
  const orderErrors = [];
  const tableBlocks = [...schemaSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+"?([a-zA-Z0-9_]+)"?\s*\(/g)];
  for (const m of tableBlocks) {
    const tbl = m[1];
    const body = extractBalanced(schemaSql, m.index + m[0].length - 1);
    const refs = [...body.matchAll(/\bREFERENCES\s+"?([a-zA-Z0-9_]+)"?\s*\(/gi)].map(r => r[1]);
    for (const ref of refs) {
      if (ref !== tbl && !seenTables.has(ref)) {
        orderErrors.push(`${tbl} references ${ref} before ${ref} is created`);
      }
    }
    seenTables.add(tbl);
  }

  console.log('=== Offline PostgreSQL Schema Validation ===');
  console.log(`SQLite baseline: tables=${sqliteTables.length}, cols=${totalCols}, fks=${totalFks}, non_pk_indexes=${totalIdx}, explicit_indexes=${sqliteExplicitIdx.length}`);
  console.log(`PG schema tables: ${createdTables.length} (missing=${missingInSchema.length})`);
  console.log(`PG rollback tables: ${droppedTables.size} (missing=${missingInRollback.length})`);
  console.log(`PG explicit indexes: ${createdIndexes.size} (missing=${missingIndexes.length})`);
  console.log(`Leftover SQLite syntax: ${leftoverSqlite.length === 0 ? 'NONE' : leftoverSqlite.join(', ')}`);
  console.log(`Unquoted PG reserved identifiers: ${reservedHits.length === 0 ? 'NONE' : reservedHits.join(', ')}`);
  console.log(`FK topological order errors: ${orderErrors.length === 0 ? 'NONE' : orderErrors.join('; ')}`);

  if (
    missingInSchema.length > 0 ||
    missingInRollback.length > 0 ||
    missingIndexes.length > 0 ||
    leftoverSqlite.length > 0 ||
    reservedHits.length > 0 ||
    orderErrors.length > 0
  ) {
    process.exitCode = 1;
    console.error('OFFLINE VALIDATION FAILED');
  } else {
    console.log('OFFLINE VALIDATION PASSED');
  }
}

async function validateOnline() {
  await import('dotenv/config');
  const { default: pg } = await import('pg');
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    console.error('Online check failed: DATABASE_URL is not set.');
    process.exitCode = 1;
    return;
  }
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: false },
  });
  let client;
  try {
    client = await pool.connect();
    const res = await client.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
    `);
    console.log(`=== Online Supabase public schema check (read-only) ===`);
    console.log(`Existing tables in public schema: ${res.rows.length}`);
    if (res.rows.length > 0) {
      console.log('Tables:', res.rows.map(r => r.tablename).join(', '));
    }
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

validateOffline();
if (process.argv.includes('--online')) {
  await validateOnline();
}
