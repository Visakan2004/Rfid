import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureAsyncDb } from '../db/connection.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from './auditService.js';

export function createBackupService({ db, config, storageService, logger = null }) {
  const adb = ensureAsyncDb(db);
  const bucket = config?.supabaseBuckets?.backups || 'backups';
  let backupInProgress = false;
  let scheduleTimer = null;

  async function createBackup({ actorUser = null, triggerType = 'manual', ipAddress = null } = {}) {
    if (backupInProgress) {
      throw new AppError(409, 'BACKUP_IN_PROGRESS', 'A database backup job is already running. Please wait for it to finish.');
    }

    backupInProgress = true;
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const suffix = crypto.randomBytes(3).toString('hex');
    const isPostgres = adb.dialect === 'postgres';
    const fileName = isPostgres
      ? `rfid_analytics_pg_backup_${ts}_${suffix}.json`
      : `rfid_analytics_backup_${ts}_${suffix}.sqlite`;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-bak-'));
    const tempPath = path.join(tempDir, fileName);

    try {
      let buffer;
      let objectPath;
      let contentType;

      if (isPostgres) {
        const tableRows = await adb.all(`
          SELECT tablename
          FROM pg_tables
          WHERE schemaname = 'public'
          ORDER BY tablename ASC
        `);
        const tablesData = {};
        const tableCounts = {};
        for (const { tablename } of tableRows) {
          if (!/^[a-zA-Z0-9_]+$/.test(tablename)) continue;
          const rows = await adb.all(`SELECT * FROM "${tablename}"`);
          tablesData[tablename] = rows;
          tableCounts[tablename] = rows.length;
        }
        const payloadObj = {
          format: 'stylehub-postgres-snapshot-v1',
          dialect: 'postgres',
          createdAt: new Date().toISOString(),
          tableCount: Object.keys(tablesData).length,
          tableCounts,
          tables: tablesData,
        };
        const dataJson = JSON.stringify(payloadObj);
        const sha256 = crypto.createHash('sha256').update(dataJson).digest('hex');
        buffer = Buffer.from(JSON.stringify({ ...payloadObj, sha256 }), 'utf8');
        objectPath = `postgres/${fileName}`;
        contentType = 'application/json; charset=utf-8';
      } else {
        const sqliteHandle = adb.raw || adb.sqliteDb || db;
        sqliteHandle.exec(`VACUUM INTO '${tempPath.replaceAll('\\', '/')}'`);
        buffer = fs.readFileSync(tempPath);
        objectPath = `sqlite/${fileName}`;
        contentType = 'application/vnd.sqlite3';
      }

      const stored = await storageService.uploadObject({
        bucket,
        objectPath,
        buffer,
        contentType,
      });

      const record = await adb.get(`
        INSERT INTO database_backups (
          file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email
        )
        VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)
        RETURNING *
      `, [
        fileName,
        stored.bucket,
        stored.objectPath,
        buffer.length,
        triggerType,
        actorUser?.id ?? null,
        actorUser?.email ?? null
      ]);

      await recordAudit(db, {
        actorUserId: actorUser?.id ?? null,
        actorEmail: actorUser?.email ?? null,
        action: 'database.backup_created',
        resourceType: 'database_backup',
        resourceId: record.id,
        ipAddress,
        metadata: { fileName, bucket: stored.bucket, objectPath: stored.objectPath, sizeBytes: buffer.length, triggerType, mode: stored.mode, dialect: adb.dialect },
      });

      logger?.info('Database backup created', { id: record.id, fileName, triggerType, mode: stored.mode, sizeBytes: buffer.length, dialect: adb.dialect });
      return record;
    } catch (err) {
      try {
        await adb.run(`
          INSERT INTO database_backups (
            file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email
          )
          VALUES (?, ?, NULL, 0, ?, 'failed', ?, ?)
        `, [fileName, bucket, triggerType, actorUser?.id ?? null, actorUser?.email ?? null]);
      } catch {
        // ignore secondary insert error
      }
      await recordAudit(db, {
        actorUserId: actorUser?.id ?? null,
        actorEmail: actorUser?.email ?? null,
        action: 'database.backup_failed',
        resourceType: 'database_backup',
        ipAddress,
        metadata: { fileName, triggerType, error: err.message },
      });
      logger?.error('Database backup failed', { fileName, triggerType, message: err.message });
      throw err;
    } finally {
      backupInProgress = false;
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  async function listBackups(limit = 50) {
    return adb.all(`
      SELECT id, file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email, created_at
      FROM database_backups
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `, [Math.min(200, Math.max(1, Number(limit) || 50))]);
  }

  async function downloadBackup(id) {
    const row = await adb.get('SELECT * FROM database_backups WHERE id = ?', [Number(id)]);
    if (!row || row.status !== 'completed' || !row.storage_path) {
      throw new AppError(404, 'NOT_FOUND', 'Completed backup file not found.');
    }
    const downloaded = await storageService.downloadObject({
      bucket: row.storage_bucket || bucket,
      objectPath: row.storage_path,
    });
    const isJson = String(row.file_name || '').endsWith('.json');
    return {
      record: row,
      buffer: downloaded.buffer,
      contentType: downloaded.contentType || (isJson ? 'application/json; charset=utf-8' : 'application/vnd.sqlite3'),
    };
  }

  /**
   * Non-destructive restore validation:
   * Downloads the backup into an isolated temp context, checks integrity/checksum,
   * and verifies core table counts without touching the live production database.
   */
  async function validateRestore(id, { actorUser = null, ipAddress = null } = {}) {
    const { record, buffer } = await downloadBackup(id);

    if (String(record.file_name || '').endsWith('.json')) {
      let parsed;
      try {
        parsed = JSON.parse(buffer.toString('utf8'));
      } catch {
        throw new AppError(422, 'BACKUP_CORRUPTED', 'PostgreSQL JSON snapshot could not be parsed.');
      }
      const { sha256, ...rest } = parsed;
      const expectedSha = crypto.createHash('sha256').update(JSON.stringify(rest)).digest('hex');
      if (!sha256 || sha256 !== expectedSha) {
        throw new AppError(422, 'BACKUP_CORRUPTED', 'PostgreSQL snapshot SHA-256 checksum verification failed.');
      }
      if (parsed.format !== 'stylehub-postgres-snapshot-v1' || !parsed.tables || typeof parsed.tables !== 'object' || Array.isArray(parsed.tables)) {
        throw new AppError(422, 'BACKUP_INVALID_SCHEMA', 'Invalid PostgreSQL snapshot format or tables container.');
      }
      const tables = Object.keys(parsed.tables);
      const requiredTables = ['products', 'rfid_tags', 'rfid_events', 'users', 'stores'];
      const missingTables = requiredTables.filter((t) => !tables.includes(t));
      if (missingTables.length > 0) {
        throw new AppError(422, 'BACKUP_INVALID_SCHEMA', `Missing core tables: ${missingTables.join(', ')}`);
      }
      for (const tbl of tables) {
        if (!Array.isArray(parsed.tables[tbl])) {
          throw new AppError(422, 'BACKUP_CORRUPTED', `Snapshot table "${tbl}" is not a valid row array.`);
        }
        if (parsed.tableCounts && Number(parsed.tableCounts[tbl]) !== parsed.tables[tbl].length) {
          throw new AppError(422, 'BACKUP_CORRUPTED', `Snapshot row count mismatch for table "${tbl}".`);
        }
      }
      const counts = {
        products: (parsed.tables.products || []).length,
        rfidTags: (parsed.tables.rfid_tags || []).length,
        rfidEvents: (parsed.tables.rfid_events || []).length,
        mirrorSessions: (parsed.tables.mirror_sessions || []).length,
        posTransactions: (parsed.tables.pos_transactions || []).length,
        users: (parsed.tables.users || []).length,
      };
      await recordAudit(db, {
        actorUserId: actorUser?.id ?? null,
        actorEmail: actorUser?.email ?? null,
        action: 'database.backup_restore_validated',
        resourceType: 'database_backup',
        resourceId: record.id,
        ipAddress,
        metadata: { fileName: record.file_name, integrity: 'ok', counts },
      });
      return {
        ok: true,
        backupId: record.id,
        fileName: record.file_name,
        sizeBytes: buffer.length,
        integrity: 'ok',
        tableCount: tables.length,
        counts,
        liveDatabaseModified: false,
        restoreInstructions:
          'Live PostgreSQL database was NOT modified. Snapshot SHA-256 checksum and core table counts verified cleanly.',
      };
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-restore-val-'));
    const tempPath = path.join(tempDir, record.file_name);

    try {
      fs.writeFileSync(tempPath, buffer);
      const testDb = new DatabaseSync(tempPath, { readOnly: true });
      try {
        const integrity = testDb.prepare('PRAGMA integrity_check').get()?.integrity_check;
        if (integrity !== 'ok') {
          throw new AppError(422, 'BACKUP_CORRUPTED', `SQLite integrity check failed: ${integrity}`);
        }
        const tables = testDb
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
          .all()
          .map((r) => r.name);
        const requiredTables = ['products', 'rfid_tags', 'rfid_events', 'users', 'stores'];
        const missingTables = requiredTables.filter((t) => !tables.includes(t));
        if (missingTables.length > 0) {
          throw new AppError(422, 'BACKUP_INVALID_SCHEMA', `Missing core tables: ${missingTables.join(', ')}`);
        }

        const counts = {
          products: testDb.prepare('SELECT COUNT(*) AS c FROM products').get().c,
          rfidTags: testDb.prepare('SELECT COUNT(*) AS c FROM rfid_tags').get().c,
          rfidEvents: testDb.prepare('SELECT COUNT(*) AS c FROM rfid_events').get().c,
          mirrorSessions: tables.includes('mirror_sessions') ? testDb.prepare('SELECT COUNT(*) AS c FROM mirror_sessions').get().c : 0,
          posTransactions: tables.includes('pos_transactions') ? testDb.prepare('SELECT COUNT(*) AS c FROM pos_transactions').get().c : 0,
          users: testDb.prepare('SELECT COUNT(*) AS c FROM users').get().c,
        };

        await recordAudit(db, {
          actorUserId: actorUser?.id ?? null,
          actorEmail: actorUser?.email ?? null,
          action: 'database.backup_restore_validated',
          resourceType: 'database_backup',
          resourceId: record.id,
          ipAddress,
          metadata: { fileName: record.file_name, integrity, counts },
        });

        return {
          ok: true,
          backupId: record.id,
          fileName: record.file_name,
          sizeBytes: buffer.length,
          integrity,
          tableCount: tables.length,
          counts,
          liveDatabaseModified: false,
          restoreInstructions:
            'Live database was NOT modified. To restore manually during a maintenance window: stop the server, replace DB_PATH with this verified .sqlite file (removing old -wal/-shm files), and restart.',
        };
      } finally {
        testDb.close();
      }
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  function startScheduledBackups({ intervalMs = 24 * 60 * 60 * 1000 } = {}) {
    if (scheduleTimer) return;
    if (!storageService.isConfigured()) {
      logger?.info('Daily scheduled Supabase backup skipped (Supabase Storage not configured)');
      return;
    }
    const safeInterval = Math.max(60 * 1000, Number(intervalMs) || 24 * 60 * 60 * 1000);
    scheduleTimer = setInterval(async () => {
      if (backupInProgress) {
        logger?.warn('Scheduled backup skipped: previous backup still running');
        return;
      }
      try {
        await createBackup({ triggerType: 'scheduled' });
      } catch (err) {
        logger?.error('Scheduled daily backup failed', { message: err.message });
      }
    }, safeInterval);
    scheduleTimer.unref?.();
    logger?.info('Daily scheduled database backups enabled', { intervalHours: Math.round(safeInterval / 3600000) });
  }

  function stopScheduledBackups() {
    if (scheduleTimer) {
      clearInterval(scheduleTimer);
      scheduleTimer = null;
    }
  }

  return {
    createBackup,
    listBackups,
    downloadBackup,
    validateRestore,
    startScheduledBackups,
    stopScheduledBackups,
    isBackupInProgress: () => backupInProgress,
  };
}
