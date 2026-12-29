import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, withTransaction } from './connection.js';
import { config } from '../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const PG_MIGRATIONS_DIR = path.join(__dirname, 'migrations_pg');

export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const checkStmt = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
  const insertStmt = db.prepare('INSERT INTO schema_migrations (version) VALUES (?)');
  const applied = [];

  for (const file of files) {
    const exists = checkStmt.get(file);
    if (exists) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        db.exec(sql);
        insertStmt.run(file);
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
    const fkIssues = db.prepare('PRAGMA foreign_key_check').all();
    if (fkIssues.length > 0) {
      throw new Error(`Foreign key integrity check failed after migration ${file}: ${JSON.stringify(fkIssues[0])}`);
    }
    applied.push(file);
  }
  return applied;
}

export async function runAsyncMigrations(adapter) {
  if (adapter.dialect === 'sqlite') {
    return runMigrations(adapter.raw);
  }

  await adapter.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
  `);

  if (!fs.existsSync(PG_MIGRATIONS_DIR)) return [];

  const files = fs
    .readdirSync(PG_MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('_rollback.sql'))
    .sort();

  const applied = [];
  for (const file of files) {
    const trackingKey = `pg:${file}`;
    const exists = await adapter.get('SELECT 1 FROM schema_migrations WHERE version = ?', [trackingKey]);
    if (exists) continue;

    const sql = fs.readFileSync(path.join(PG_MIGRATIONS_DIR, file), 'utf8');
    await adapter.transaction(async (tx) => {
      // Strip outer BEGIN;/COMMIT; if present so tx wrapper controls transaction boundaries
      const cleaned = sql
        .replace(/^\s*BEGIN\s*;/im, '')
        .replace(/COMMIT\s*;\s*$/im, '');
      await tx.exec(cleaned);
      await tx.run('INSERT INTO schema_migrations (version) VALUES (?) ON CONFLICT DO NOTHING', [trackingKey]);
    });
    applied.push(trackingKey);
  }
  return applied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const db = openDatabase(config.dbPath);
  const applied = runMigrations(db);
  console.log('Migrations complete:', applied.length ? applied.join(', ') : 'already up to date');
  db.close();
}
