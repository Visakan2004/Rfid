import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../server/config.js';
import {
  translateSqlPlaceholders,
  resolvePostgresSslConfig,
  openAsyncDatabase,
  createPostgresAsyncAdapter,
} from '../server/db/connection.js';
import { runAsyncMigrations } from '../server/db/migrate.js';
import { createErrorHandler } from '../server/middleware/errorHandler.js';
import { createSimulationService } from '../server/services/simulationService.js';
import { recalculateAllSessions } from '../server/services/sessionizationService.js';
import { createBackupService } from '../server/services/backupService.js';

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

  it('rolls back failed Postgres transactions and releases the client', async () => {
    const executed = [];
    let released = false;
    const mockClient = {
      async query(sql) {
        executed.push(sql.trim());
        return { rowCount: 0, rows: [] };
      },
      release() {
        released = true;
      },
    };
    const mockPool = {
      async query() {
        return { rowCount: 0, rows: [] };
      },
      async connect() {
        return mockClient;
      },
      async end() {},
    };

    const pgDb = createPostgresAsyncAdapter(mockPool);
    await assert.rejects(
      () =>
        pgDb.transaction(async (tx) => {
          await tx.run('INSERT INTO products (sku, name) VALUES (?, ?)', ['SKU-RB', 'Rollback Item']);
          throw new Error('tx failure');
        }),
      /tx failure/
    );
    assert.ok(executed.includes('BEGIN'));
    assert.ok(executed.includes('ROLLBACK'));
    assert.ok(!executed.includes('COMMIT'));
    assert.equal(released, true);
  });

  it('maps PostgreSQL error codes safely without exposing internals in production', () => {
    const handler = createErrorHandler(null, true);
    const runErr = (err) => {
      let statusCode = 200;
      let body = null;
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(payload) {
          body = payload;
          return this;
        },
      };
      handler(err, { method: 'POST', originalUrl: '/api/test' }, res, () => {});
      return { statusCode, body };
    };

    assert.equal(runErr({ code: '23505', message: 'duplicate key' }).statusCode, 409);
    assert.equal(runErr({ code: '23503', message: 'fk violation' }).statusCode, 400);
    assert.equal(runErr({ code: '22P02', message: 'invalid input syntax' }).statusCode, 400);
    assert.equal(runErr({ code: '23502', message: 'not null violation' }).statusCode, 400);
    assert.equal(runErr({ code: '57014', message: 'canceling statement due to statement timeout' }).statusCode, 504);
    assert.equal(runErr({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }).statusCode, 504);
    assert.equal(runErr(new Error('Query read timeout')).statusCode, 504);
    assert.equal(runErr(new Error('Connection terminated due to connection timeout')).statusCode, 504);
    assert.equal(runErr({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }).statusCode, 503);
    assert.equal(runErr({ code: 'ECONNRESET', message: 'read ECONNRESET' }).statusCode, 503);
    assert.equal(runErr({ code: '57P01', message: 'terminating connection' }).statusCode, 503);
    assert.equal(runErr({ code: '57P03', message: 'cannot connect now' }).statusCode, 503);
    assert.equal(runErr({ code: '08006', message: 'connection failure' }).statusCode, 503);
    const internal = runErr(new Error('secret connection detail'));
    assert.equal(internal.statusCode, 500);
    assert.equal(internal.body.message, 'An unexpected server error occurred.');
  });

  it('guards SQLite-only sync helpers when invoked with a PostgreSQL adapter', () => {
    const mockPg = createPostgresAsyncAdapter({
      async query() { return { rowCount: 0, rows: [] }; },
      async connect() { return { async query() { return { rowCount: 0, rows: [] }; }, release() {} }; },
      async end() {},
    });
    const sim = createSimulationService(mockPg, {});
    assert.throws(() => sim.ensureLogicalZonesAndVirtualReaders(), /SQLite-only/);
    assert.throws(() => sim.ensure500GarmentCatalog(), /SQLite-only/);
    assert.throws(() => sim.generateHistoricalBaseline(), /SQLite-only/);
    assert.throws(() => recalculateAllSessions(mockPg), /recalculateAllSessionsAsync/);
  });

  it('creates and validates PostgreSQL JSON snapshot backups and rejects corrupted snapshots', async () => {
    const storedObjects = new Map();
    const backups = [];
    const mockPool = {
      async query(sql, params = []) {
        if (sql.includes('FROM pg_tables')) {
          return {
            rowCount: 5,
            rows: [
              { tablename: 'products' },
              { tablename: 'rfid_tags' },
              { tablename: 'rfid_events' },
              { tablename: 'users' },
              { tablename: 'stores' },
            ],
          };
        }
        if (sql.startsWith('SELECT * FROM "')) {
          return { rowCount: 1, rows: [{ id: 1 }] };
        }
        if (sql.includes('INSERT INTO database_backups')) {
          const rec = {
            id: 101,
            file_name: params[0],
            storage_bucket: params[1],
            storage_path: params[2],
            size_bytes: params[3],
            trigger_type: params[4],
            status: 'completed',
          };
          backups.push(rec);
          return { rowCount: 1, rows: [rec] };
        }
        if (sql.includes('FROM database_backups WHERE id =')) {
          return { rowCount: 1, rows: backups };
        }
        return { rowCount: 0, rows: [] };
      },
      async connect() {
        return { async query() { return { rowCount: 0, rows: [] }; }, release() {} };
      },
      async end() {},
    };
    const pgDb = createPostgresAsyncAdapter(mockPool);
    const mockStorage = {
      isConfigured: () => true,
      async uploadObject({ bucket, objectPath, buffer, contentType }) {
        storedObjects.set(objectPath, { buffer, contentType });
        return { bucket, objectPath, mode: 'supabase' };
      },
      async downloadObject({ objectPath }) {
        return storedObjects.get(objectPath);
      },
    };

    const backupSvc = createBackupService({ db: pgDb, config: {}, storageService: mockStorage });
    const created = await backupSvc.createBackup({ triggerType: 'manual' });
    assert.ok(created.file_name.endsWith('.json'));

    const validated = await backupSvc.validateRestore(created.id);
    assert.equal(validated.ok, true);
    assert.equal(validated.integrity, 'ok');
    assert.equal(validated.liveDatabaseModified, false);
    assert.equal(validated.counts.products, 1);

    // Tamper with snapshot tableCounts while recomputing SHA-256 -> must fail row count check
    const rawObj = JSON.parse(storedObjects.get(created.storage_path).buffer.toString('utf8'));
    const { sha256: _oldSha, ...withoutSha } = rawObj;
    withoutSha.tableCounts.products = 999;
    const tamperedSha = crypto.createHash('sha256').update(JSON.stringify(withoutSha)).digest('hex');
    storedObjects.set(created.storage_path, {
      buffer: Buffer.from(JSON.stringify({ ...withoutSha, sha256: tamperedSha }), 'utf8'),
      contentType: 'application/json',
    });
    await assert.rejects(() => backupSvc.validateRestore(created.id), /row count mismatch/i);

    // Tamper with bytes without updating SHA-256 -> must fail checksum check
    withoutSha.tableCounts.products = 1;
    storedObjects.set(created.storage_path, {
      buffer: Buffer.from(JSON.stringify({ ...withoutSha, sha256: 'badsha' }), 'utf8'),
      contentType: 'application/json',
    });
    await assert.rejects(() => backupSvc.validateRestore(created.id), /checksum/i);
  });
});
