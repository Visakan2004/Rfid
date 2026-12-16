import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const { Pool } = pg;

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -16000;');
  return db;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

/**
 * Convert SQLite `?` positional placeholders to PostgreSQL `$1, $2, ...`
 * while ignoring `?` inside single-quoted literals or SQL comments.
 */
export function translateSqlPlaceholders(sql) {
  let out = '';
  let paramIndex = 1;
  let inSingleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i += 1;
        inBlockComment = false;
      }
      continue;
    }
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += "'";
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      out += '--';
      i += 1;
      inLineComment = true;
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '/*';
      i += 1;
      inBlockComment = true;
      continue;
    }
    if (ch === "'") {
      out += ch;
      inSingleQuote = true;
      continue;
    }
    if (ch === '?') {
      out += `$${paramIndex}`;
      paramIndex += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

export function resolvePostgresSslConfig(databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') return false;
    const host = parsed.hostname.toLowerCase();
    if ((host === 'localhost' || host === '127.0.0.1') && sslMode !== 'require') {
      return false;
    }
  } catch {
    // default to SSL enabled for remote poolers
  }
  return { rejectUnauthorized: false };
}

function normalizeParams(params) {
  if (params === undefined || params === null) return [];
  return Array.isArray(params) ? params : [params];
}

export function createSqliteAsyncAdapter(sqliteDb, { ownsDb = false } = {}) {
  const adapter = {
    dialect: 'sqlite',
    raw: sqliteDb,
    async get(sql, params = []) {
      const stmt = sqliteDb.prepare(sql);
      return stmt.get(...normalizeParams(params));
    },
    async all(sql, params = []) {
      const stmt = sqliteDb.prepare(sql);
      return stmt.all(...normalizeParams(params));
    },
    async run(sql, params = []) {
      const stmt = sqliteDb.prepare(sql);
      const info = stmt.run(...normalizeParams(params));
      return {
        changes: Number(info?.changes ?? 0),
        lastInsertRowid: info?.lastInsertRowid ?? null,
      };
    },
    async exec(sql) {
      sqliteDb.exec(sql);
    },
    async transaction(fn) {
      sqliteDb.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn(adapter);
        sqliteDb.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK;');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    async close() {
      if (ownsDb && typeof sqliteDb.close === 'function') {
        sqliteDb.close();
      }
    },
  };
  return adapter;
}

function buildPgExecutor(queryable) {
  return {
    dialect: 'postgres',
    async get(sql, params = []) {
      const res = await queryable.query(translateSqlPlaceholders(sql), normalizeParams(params));
      return res.rows[0];
    },
    async all(sql, params = []) {
      const res = await queryable.query(translateSqlPlaceholders(sql), normalizeParams(params));
      return res.rows;
    },
    async run(sql, params = []) {
      const res = await queryable.query(translateSqlPlaceholders(sql), normalizeParams(params));
      return {
        changes: Number(res.rowCount ?? 0),
        lastInsertRowid: res.rows?.[0]?.id ?? null,
        rows: res.rows ?? [],
      };
    },
    async exec(sql) {
      await queryable.query(sql);
    },
  };
}

export function createPostgresAsyncAdapter(pool, { ownsPool = true } = {}) {
  const base = buildPgExecutor(pool);
  return {
    ...base,
    raw: pool,
    async transaction(fn) {
      const client = await pool.connect();
      const txExecutor = {
        ...buildPgExecutor(client),
        raw: client,
      };
      try {
        await client.query('BEGIN');
        const result = await fn(txExecutor);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      if (ownsPool && typeof pool.end === 'function') {
        await pool.end();
      }
    },
  };
}

export function openAsyncDatabase(options = {}) {
  const { dbClient = 'sqlite', dbPath = ':memory:', databaseUrl = '', maxPool = 10 } = options;
  if (dbClient === 'postgres') {
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required when dbClient is postgres.');
    }
    const pool = new Pool({
      connectionString: databaseUrl,
      max: maxPool,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 30000,
      ssl: resolvePostgresSslConfig(databaseUrl),
    });
    return createPostgresAsyncAdapter(pool, { ownsPool: true });
  }
  const sqliteDb = openDatabase(dbPath);
  return createSqliteAsyncAdapter(sqliteDb, { ownsDb: true });
}

export function ensureAsyncDb(db) {
  if (db && typeof db.get === 'function' && db.dialect) {
    return db;
  }
  if (db && typeof db.prepare === 'function') {
    return createSqliteAsyncAdapter(db, { ownsDb: false });
  }
  throw new Error('Invalid database handle passed to ensureAsyncDb.');
}
