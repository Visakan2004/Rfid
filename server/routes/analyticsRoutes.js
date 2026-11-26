import { Router } from 'express';
import { recalculateAllSessions } from '../services/sessionizationService.js';
import { recordAudit } from '../services/auditService.js';

export function createAnalyticsRoutes({ db, authMiddleware, analyticsService, overheadRfidService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  router.get('/executive', authenticate, requirePermission('dashboard.view'), (req, res) => {
    const data = analyticsService.getExecutiveDashboard(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/interactions', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = analyticsService.getInteractionAnalytics(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/products', authenticate, requirePermission('products.view'), (req, res) => {
    const data = analyticsService.getProductIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/zones', authenticate, requirePermission('stores.view'), (req, res) => {
    const data = analyticsService.getStoreZoneIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/business-intelligence', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = analyticsService.getBusinessIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  // Overhead RFID Intelligence (i-TEK SkaniXa ZX-OH reference)
  router.get('/overhead', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = overheadRfidService.getOverheadAnalytics(req.query, req.auth.user);
    res.json(data);
  });

  router.post('/overhead/simulation', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    const result = overheadRfidService.toggleSimulation(req.body || {});
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'overhead.simulation_updated',
      resourceType: 'overhead_rfid',
      ipAddress: req.ip,
      metadata: result,
    });
    res.json(result);
  });

  router.post('/overhead/ingest', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    const result = overheadRfidService.ingestLiveEvent(req.body || {});
    if (!result.accepted) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: result.reason });
    }
    return res.status(201).json(result);
  });

  router.post('/recalculate-sessions', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const summary = recalculateAllSessions(db);
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'analytics.sessions_recalculated',
      resourceType: 'interaction_sessions',
      ipAddress: req.ip,
      metadata: summary,
    });
    res.json({ ok: true, summary });
  });

  return router;
}
