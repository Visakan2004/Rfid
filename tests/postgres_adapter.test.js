import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';
import {
  translateSqlPlaceholders,
  resolvePostgresSslConfig,
  openAsyncDatabase,
  createPostgresAsyncAdapter,
} from '../server/db/connection.js';
import { runAsyncMigrations } from '../server/db/migrate.js';

describe('Stage 1: Async Database Adapter & PostgreSQL Readiness', () => {
  it('translates SQLite ? placeholders to PostgreSQL $1..$n while ignoring strings and comments', () => {
    const input = `
      -- comment with ?
      SELECT id, 'what?' AS q, 'it''s?' AS q2 /* block ? */
      FROM products
      WHERE sku = ? AND department = ?
    `;
    const actual = translateSqlPlaceholders(input);
    assert.ok(actual.includes("-- comment with ?"));
    assert.ok(actual.includes("'what?' AS q"));
    assert.ok(actual.includes("'it''s?' AS q2"));
    assert.ok(actual.includes("/* block ? */"));
    assert.ok(actual.includes("WHERE sku = $1 AND department = $2"));
  });

  it('resolves SSL config safely for Supabase remote poolers and local development', () => {
    assert.deepEqual(
      resolvePostgresSslConfig('postgresql://user:pass@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres'),
      { rejectUnauthorized: false }
    );
    assert.equal(resolvePostgresSslConfig('postgresql://postgres:pass@localhost:5432/stylehub'), false);
    assert.deepEqual(
      resolvePostgresSslConfig('postgresql://postgres:pass@localhost:5432/stylehub?sslmode=require'),
      { rejectUnauthorized: false }
    );
    assert.equal(
      resolvePostgresSslConfig('postgresql://user:pass@remote.example.com:5432/db?sslmode=disable'),
      false
    );
  });

  it('selects dbClient in loadConfig based on DATABASE_URL and allows DB_CLIENT=sqlite rollback', () => {
    const sqliteCfg = loadConfig({ databaseUrl: '', dbClient: '' });
    assert.equal(sqliteCfg.dbClient, 'sqlite');

    const pgCfg = loadConfig({ databaseUrl: 'postgresql://user:pass@host:5432/db', dbClient: '' });
    assert.equal(pgCfg.dbClient, 'postgres');

    const rollbackCfg = loadConfig({ databaseUrl: 'postgresql://user:pass@host:5432/db', dbClient: 'sqlite' });
    assert.equal(rollbackCfg.dbClient, 'sqlite');
  });

  it('supports async CRUD, migrations, and atomic transactions on SQLite adapter', async () => {
    const db = openAsyncDatabase({ dbClient: 'sqlite', dbPath: ':memory:' });
    try {
      const applied = await runAsyncMigrations(db);
      assert.ok(applied.length >= 15);

      const storeRes = await db.run(
        'INSERT INTO stores (code, name, address, city, country, timezone) VALUES (?, ?, ?, ?, ?, ?)',
        ['ST-TEST', 'Test Store', '100 Main St', 'Chennai', 'India', 'Asia/Kolkata']
      );
      assert.equal(storeRes.changes, 1);
      assert.ok(Number(storeRes.lastInsertRowid) > 0);

      const row = await db.get('SELECT code, name FROM stores WHERE id = ?', [storeRes.lastInsertRowid]);
      assert.equal(row.code, 'ST-TEST');

      await assert.rejects(
        () =>
          db.transaction(async (tx) => {
            await tx.run(
              'INSERT INTO stores (code, name, address, city, country, timezone) VALUES (?, ?, ?, ?, ?, ?)',
              ['ST-ROLLBACK', 'Should Rollback', '200 Side St', 'Mumbai', 'India', 'Asia/Kolkata']
            );
            throw new Error('force rollback');
          }),
        /force rollback/
      );

      const rolledBack = await db.get('SELECT 1 FROM stores WHERE code = ?', ['ST-ROLLBACK']);
      assert.equal(rolledBack, undefined);
    } finally {
      await db.close();
    }
  });

  it('translates placeholders and manages client transactions on Postgres adapter', async () => {
    const executed = [];
    let released = false;
    let poolEnded = false;

    const mockClient = {
      async query(sql, params = []) {
        executed.push({ sql: sql.trim(), params });
        if (sql.includes('RETURNING id')) return { rowCount: 1, rows: [{ id: 42 }] };
        if (sql.startsWith('SELECT')) return { rowCount: 1, rows: [{ id: 42, sku: 'SKU-1' }] };
        return { rowCount: 1, rows: [] };
      },
      release() {
        released = true;
      },
    };

    const mockPool = {
      async query(sql, params = []) {
        executed.push({ sql: sql.trim(), params });
        if (sql.startsWith('SELECT')) return { rowCount: 1, rows: [{ id: 42, sku: 'SKU-1' }] };
        return { rowCount: 1, rows: [] };
      },
      async connect() {
        return mockClient;
      },
      async end() {
        poolEnded = true;
      },
    };

    const pgDb = createPostgresAsyncAdapter(mockPool);
    const got = await pgDb.get('SELECT id, sku FROM products WHERE sku = ?', ['SKU-1']);
    assert.equal(got.id, 42);
    assert.equal(executed[0].sql, 'SELECT id, sku FROM products WHERE sku = $1');

    const txId = await pgDb.transaction(async (tx) => {
      const res = await tx.run('INSERT INTO products (sku, name) VALUES (?, ?) RETURNING id', ['SKU-2', 'Kurti']);
      return res.lastInsertRowid;
    });
    assert.equal(txId, 42);
    assert.equal(released, true);
    assert.ok(executed.some((e) => e.sql === 'BEGIN'));
    assert.ok(executed.some((e) => e.sql === 'COMMIT'));

    await pgDb.close();
    assert.equal(poolEnded, true);
  });
});
