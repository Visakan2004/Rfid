import { Router } from 'express';

export function createReportRoutes({ db, authMiddleware, reportService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  router.get('/preview', authenticate, requirePermission('reports.view'), (req, res) => {
    const reportType = String(req.query.reportType || 'executive_summary');
    const dataset = reportService.buildReportDataset({
      reportType,
      filters: req.query,
      authUser: req.auth.user,
    });
    res.json(dataset);
  });

  router.post('/export', authenticate, verifyCsrf, requirePermission('reports.export'), async (req, res, next) => {
    try {
      const { reportType = 'executive_summary', format = 'csv', filters = {} } = req.body || {};
      const dataset = reportService.buildReportDataset({
        reportType,
        filters,
        authUser: req.auth.user,
      });

      const ctx = { user: req.auth.user, ipAddress: req.ip };

      if (format === 'csv') {
        const { fileName, buffer } = reportService.exportCsv(dataset, ctx);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      if (format === 'xlsx') {
        const { fileName, buffer } = await reportService.exportExcel(dataset, ctx);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      if (format === 'pdf') {
        const { fileName, buffer } = await reportService.exportPdf(dataset, ctx);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      return res.status(400).json({ error: 'UNSUPPORTED_FORMAT', message: 'Supported formats: pdf, csv, xlsx.' });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/history', authenticate, requirePermission('reports.view'), (req, res) => {
    const items = db.prepare(`
      SELECT r.*, u.full_name AS generated_by_name, u.email AS generated_by_email
      FROM reports r
      LEFT JOIN users u ON u.id = r.generated_by
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 50
    `).all();
    res.json({ items });
  });

  return router;
}
