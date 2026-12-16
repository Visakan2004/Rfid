import { Router } from 'express';
import { ensureAsyncDb } from '../db/connection.js';

export function createReportRoutes({ db, config = {}, authMiddleware, reportService, storageService = null }) {
  const adb = ensureAsyncDb(db);
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const reportsBucket = config?.supabaseBuckets?.reports || 'reports';

  async function persistReportToStorage({ reportId, fileName, buffer, contentType }) {
    if (!storageService || !reportId) return;
    const ym = new Date().toISOString().slice(0, 7);
    const objectPath = `${ym}/${fileName}`;
    const stored = await storageService.uploadObject({
      bucket: reportsBucket,
      objectPath,
      buffer,
      contentType,
    });
    await adb.run(`UPDATE reports SET storage_bucket = ?, storage_path = ? WHERE id = ?`, [
      stored.bucket,
      stored.objectPath,
      reportId
    ]);
  }

  router.get('/preview', authenticate, requirePermission('reports.view'), async (req, res, next) => {
    try {
      const reportType = String(req.query.reportType || 'executive_summary');
      const dataset = await reportService.buildReportDataset({
        reportType,
        filters: req.query,
        authUser: req.auth.user,
      });
      res.json(dataset);
    } catch (err) {
      next(err);
    }
  });

  router.post('/export', authenticate, verifyCsrf, requirePermission('reports.export'), async (req, res, next) => {
    try {
      const { reportType = 'executive_summary', format = 'csv', filters = {} } = req.body || {};
      const dataset = await reportService.buildReportDataset({
        reportType,
        filters,
        authUser: req.auth.user,
      });

      const ctx = { user: req.auth.user, ipAddress: req.ip };

      if (format === 'csv') {
        const { reportId, fileName, buffer } = await reportService.exportCsv(dataset, ctx);
        await persistReportToStorage({ reportId, fileName, buffer, contentType: 'text/csv; charset=utf-8' });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      if (format === 'xlsx') {
        const { reportId, fileName, buffer } = await reportService.exportExcel(dataset, ctx);
        await persistReportToStorage({
          reportId,
          fileName,
          buffer,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      if (format === 'pdf') {
        const { reportId, fileName, buffer } = await reportService.exportPdf(dataset, ctx);
        await persistReportToStorage({ reportId, fileName, buffer, contentType: 'application/pdf' });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      return res.status(400).json({ error: 'UNSUPPORTED_FORMAT', message: 'Supported formats: pdf, csv, xlsx.' });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/history', authenticate, requirePermission('reports.view'), async (req, res, next) => {
    try {
      const items = await adb.all(`
        SELECT r.*, u.full_name AS generated_by_name, u.email AS generated_by_email
        FROM reports r
        LEFT JOIN users u ON u.id = r.generated_by
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT 50
      `);
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/download', authenticate, requirePermission('reports.view'), async (req, res, next) => {
    try {
      const row = await adb.get('SELECT * FROM reports WHERE id = ?', [Number(req.params.id)]);
      if (!row) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Report not found.' });
      }
      if (!row.storage_path || !storageService) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Report file is not stored in object storage.' });
      }
      const downloaded = await storageService.downloadObject({
        bucket: row.storage_bucket || reportsBucket,
        objectPath: row.storage_path,
      });
      res.setHeader('Content-Type', downloaded.contentType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${row.file_name}"`);
      return res.send(downloaded.buffer);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
