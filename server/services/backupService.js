import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from './auditService.js';

export function createBackupService({ db, config, storageService, logger = null }) {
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
    const fileName = `rfid_analytics_backup_${ts}_${suffix}.sqlite`;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-bak-'));
    const tempPath = path.join(tempDir, fileName);

    try {
      db.exec(`VACUUM INTO '${tempPath.replaceAll('\\', '/')}'`);
      const buffer = fs.readFileSync(tempPath);
      const objectPath = `sqlite/${fileName}`;

      const stored = await storageService.uploadObject({
        bucket,
        objectPath,
        buffer,
        contentType: 'application/vnd.sqlite3',
      });

      const info = db.prepare(`
        INSERT INTO database_backups (
          file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email
        )
        VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)
      `).run(
        fileName,
        stored.bucket,
        stored.objectPath,
        buffer.length,
        triggerType,
        actorUser?.id ?? null,
        actorUser?.email ?? null
      );

      const record = db.prepare('SELECT * FROM database_backups WHERE id = ?').get(Number(info.lastInsertRowid));
      recordAudit(db, {
        actorUserId: actorUser?.id ?? null,
        actorEmail: actorUser?.email ?? null,
        action: 'database.backup_created',
        resourceType: 'database_backup',
        resourceId: record.id,
        ipAddress,
        metadata: { fileName, bucket: stored.bucket, objectPath: stored.objectPath, sizeBytes: buffer.length, triggerType, mode: stored.mode },
      });

      logger?.info('Database backup created', { id: record.id, fileName, triggerType, mode: stored.mode, sizeBytes: buffer.length });
      return record;
    } catch (err) {
      try {
        db.prepare(`
          INSERT INTO database_backups (
            file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email
          )
          VALUES (?, ?, NULL, 0, ?, 'failed', ?, ?)
        `).run(fileName, bucket, triggerType, actorUser?.id ?? null, actorUser?.email ?? null);
      } catch {
        // ignore secondary insert error
      }
      recordAudit(db, {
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

  function listBackups(limit = 50) {
    return db.prepare(`
      SELECT id, file_name, storage_bucket, storage_path, size_bytes, trigger_type, status, created_by, created_by_email, created_at
      FROM database_backups
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(Math.min(200, Math.max(1, Number(limit) || 50)));
  }

  async function downloadBackup(id) {
    const row = db.prepare('SELECT * FROM database_backups WHERE id = ?').get(Number(id));
    if (!row || row.status !== 'completed' || !row.storage_path) {
      throw new AppError(404, 'NOT_FOUND', 'Completed backup file not found.');
    }
    const downloaded = await storageService.downloadObject({
      bucket: row.storage_bucket || bucket,
      objectPath: row.storage_path,
    });
    return {
      record: row,
      buffer: downloaded.buffer,
      contentType: downloaded.contentType || 'application/vnd.sqlite3',
    };
  }

  /**
   * Non-destructive restore validation:
   * Downloads the backup into an isolated temp file, runs PRAGMA integrity_check,
   * and verifies core table counts without touching the live production database.
   */
  async function validateRestore(id, { actorUser = null, ipAddress = null } = {}) {
    const { record, buffer } = await downloadBackup(id);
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

        recordAudit(db, {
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
