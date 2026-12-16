import { Router } from 'express';
import multer from 'multer';
import { ensureAsyncDb } from '../db/connection.js';
import { MAX_UPLOAD_BYTES } from '../services/datasetService.js';
import { recordAudit } from '../services/auditService.js';

export function createDatasetRoutes({ db, config = {}, authMiddleware, datasetService, storageService = null }) {
  const adb = ensureAsyncDb(db);
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const datasetsBucket = config?.supabaseBuckets?.datasets || 'datasets';
  const pendingFiles = new Map();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES },
  });

  function handleUpload(req, res, next) {
    upload.single('file')(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          error: 'UPLOAD_ERROR',
          message: err.message || 'Invalid file upload.',
        });
      }
      return next();
    });
  }

  router.get('/summary', authenticate, requirePermission('datasets.view'), async (req, res, next) => {
    try {
      const datasets = await datasetService.getDatasetSummaries();
      res.json({
        datasets,
        fields: datasetService.DATASET_FIELDS,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/history', authenticate, requirePermission('datasets.view'), async (req, res, next) => {
    try {
      const datasetKey = String(req.query.datasetKey || 'all');
      const limit = Number(req.query.limit || 50);
      const history = (await datasetService.listImportHistory(datasetKey, limit)).map((row) => ({
        ...row,
        errors: (() => {
          try {
            return JSON.parse(row.errors_json || '[]');
          } catch {
            return [];
          }
        })(),
      }));
      res.json({ history });
    } catch (err) {
      next(err);
    }
  });

  router.get('/template', authenticate, requirePermission('datasets.view'), async (req, res, next) => {
    try {
      const datasetKey = String(req.query.datasetKey || 'all');
      const buf = await datasetService.generateTemplateWorkbook(datasetKey);
      const filename = datasetKey === 'all' ? 'stylehub_all_datasets_template.xlsx' : `stylehub_${datasetKey}_template.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(Buffer.from(buf));
    } catch (err) {
      next(err);
    }
  });

  router.get('/history/:batchId/errors/export', authenticate, requirePermission('datasets.view'), async (req, res, next) => {
    try {
      const batch = await adb.get('SELECT * FROM dataset_imports WHERE id = ?', [Number(req.params.batchId)]);
      if (!batch) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Import batch not found.' });
      }
      const errors = JSON.parse(batch.errors_json || '[]');
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const out = await datasetService.generateErrorReportBuffer(errors, format);
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${batch.batch_code}_errors.${out.ext}"`);
      res.send(out.buffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:key/records', authenticate, requirePermission('datasets.view'), async (req, res) => {
    try {
      const result = await datasetService.queryDatasetRecords({
        datasetKey: req.params.key,
        department: req.query.department || 'all',
        search: req.query.search || '',
        storeId: req.query.storeId || 'all',
        dataSource: req.query.dataSource || 'all',
        stockStatus: req.query.stockStatus || 'all',
        category: req.query.category || 'all',
        sortBy: req.query.sortBy || 'id',
        sortDir: req.query.sortDir || 'desc',
        page: req.query.page || 1,
        pageSize: req.query.pageSize || 25,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: 'BAD_REQUEST', message: err.message });
    }
  });

  router.get('/:key/export', authenticate, requirePermission('datasets.export'), async (req, res, next) => {
    try {
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const columns = req.query.columns ? String(req.query.columns).split(',').map((s) => s.trim()).filter(Boolean) : null;
      const out = await datasetService.exportDatasetBuffer({
        datasetKey: req.params.key,
        filters: {
          department: req.query.department || 'all',
          search: req.query.search || '',
          storeId: req.query.storeId || 'all',
          dataSource: req.query.dataSource || 'all',
          stockStatus: req.query.stockStatus || 'all',
          category: req.query.category || 'all',
        },
        columns,
        format,
      });

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'DATASET_EXPORTED',
        resourceType: 'dataset',
        resourceId: req.params.key,
        ipAddress: req.ip,
        metadata: { format, rowCount: out.rowCount },
      });

      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}_export.${out.ext}"`);
      res.send(out.buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post('/preview', authenticate, verifyCsrf, requirePermission('datasets.import'), handleUpload, async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No file uploaded.' });
      }
      const datasetKey = req.body.datasetKey || 'mens_collection';
      const importMode = req.body.importMode === 'upsert' ? 'upsert' : 'insert_only';
      const sheetMappings = req.body.sheetMappings ? JSON.parse(req.body.sheetMappings) : null;
      const columnMappings = req.body.columnMappings ? JSON.parse(req.body.columnMappings) : null;

      const preview = await datasetService.parseAndPreviewUpload({
        buffer: req.file.buffer,
        fileName: req.file.originalname,
        datasetKey,
        sheetMappings,
        columnMappings,
        importMode,
      });
      if (preview?.previewId) {
        pendingFiles.set(preview.previewId, {
          buffer: req.file.buffer,
          fileName: req.file.originalname,
          mimeType: req.file.mimetype || 'application/octet-stream',
          expiresAt: Date.now() + 30 * 60 * 1000,
        });
      }
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: 'IMPORT_VALIDATION_ERROR', message: err.message });
    }
  });

  router.post('/preview/:previewId/revalidate', authenticate, verifyCsrf, requirePermission('datasets.import'), async (req, res) => {
    try {
      const preview = await datasetService.revalidatePreview({
        previewId: req.params.previewId,
        sheetMappings: req.body.sheetMappings,
        columnMappings: req.body.columnMappings,
        importMode: req.body.importMode,
      });
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: 'REVALIDATE_ERROR', message: err.message });
    }
  });

  router.post('/confirm', authenticate, verifyCsrf, requirePermission('datasets.import'), async (req, res, next) => {
    try {
      const { previewId, selectedWorksheets, overwriteConfirmed = false, simulateFailure = false } = req.body || {};
      if (!previewId) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'previewId is required.' });
      }
      const result = await datasetService.confirmImport({
        previewId,
        selectedWorksheets,
        overwriteConfirmed: Boolean(overwriteConfirmed),
        user: req.auth.user,
        ipAddress: req.ip,
        simulateFailure: Boolean(simulateFailure),
      });

      const pending = pendingFiles.get(previewId);
      pendingFiles.delete(previewId);
      if (pending && storageService && Array.isArray(result.batches) && result.batches.length > 0) {
        const safeName = String(pending.fileName || 'dataset.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_');
        const primaryCode = result.batches[0].batchCode || `IMP-${Date.now()}`;
        const objectPath = `${primaryCode}/${safeName}`;
        const stored = await storageService.uploadObject({
          bucket: datasetsBucket,
          objectPath,
          buffer: pending.buffer,
          contentType: pending.mimeType,
        });
        for (const b of result.batches) {
          if (b.batchId) await adb.run(`UPDATE dataset_imports SET storage_bucket = ?, storage_path = ? WHERE id = ?`, [stored.bucket, stored.objectPath, b.batchId]);
        }
        result.storageBucket = stored.bucket;
        result.storagePath = stored.objectPath;
      }

      return res.status(201).json(result);
    } catch (err) {
      if (err?.status >= 500) return next(err);
      const status = err.statusCode || err.status || 400;
      return res.status(status).json({ error: err.code || 'IMPORT_CONFIRM_ERROR', message: err.message });
    }
  });

  router.get('/history/:batchId/download', authenticate, requirePermission('datasets.view'), async (req, res, next) => {
    try {
      const batch = await adb.get('SELECT * FROM dataset_imports WHERE id = ?', [Number(req.params.batchId)]);
      if (!batch) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Import batch not found.' });
      }
      if (!batch.storage_path || !storageService) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Original dataset file is not stored in object storage.' });
      }
      const downloaded = await storageService.downloadObject({
        bucket: batch.storage_bucket || datasetsBucket,
        objectPath: batch.storage_path,
      });
      res.setHeader('Content-Type', downloaded.contentType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${batch.file_name}"`);
      return res.send(downloaded.buffer);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/history/:batchId/rollback', authenticate, verifyCsrf, requirePermission('datasets.import'), async (req, res) => {
    try {
      const result = await datasetService.rollbackImport(Number(req.params.batchId), {
        user: req.auth.user,
        ipAddress: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: 'ROLLBACK_ERROR', message: err.message });
    }
  });

  router.post('/errors/export', authenticate, verifyCsrf, requirePermission('datasets.import'), async (req, res, next) => {
    try {
      const errors = Array.isArray(req.body?.errors) ? req.body.errors : [];
      const format = String(req.body?.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const out = await datasetService.generateErrorReportBuffer(errors, format);
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="import_errors_report.${out.ext}"`);
      res.send(out.buffer);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
