import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from './auditService.js';

export function createBackupService({ db, config, storageService, logger = null }) {
  const bucket = config?.supabaseBuckets?.backups || 'backups';

  async function createBackup({ actorUser = null, triggerType = 'manual', ipAddress = null } = {}) {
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
        metadata: { fileName, bucket: stored.bucket, objectPath: stored.objectPath, sizeBytes: buffer.length, mode: stored.mode },
      });

      logger?.info('Database backup created', { id: record.id, fileName, mode: stored.mode, sizeBytes: buffer.length });
      return record;
    } finally {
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
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Backup record not found.');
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

  return {
    createBackup,
    listBackups,
    downloadBackup,
  };
}
