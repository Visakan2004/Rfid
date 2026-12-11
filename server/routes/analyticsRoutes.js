import { Router } from 'express';
import { recalculateAllSessions } from '../services/sessionizationService.js';
import { recordAudit } from '../services/auditService.js';
import { createAiIntelligenceService } from '../services/aiIntelligenceService.js';

export function createAnalyticsRoutes({ db, authMiddleware, analyticsService, overheadRfidService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const aiService = createAiIntelligenceService(db);

  router.get('/executive', authenticate, requirePermission('dashboard.view'), (req, res) => {
    const data = analyticsService.getExecutiveDashboard(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/interactions', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = analyticsService.getInteractionAnalytics(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/sessions/:id', authenticate, requirePermission('analytics.view'), (req, res) => {
    const detail = analyticsService.getSessionDetail(Number(req.params.id), req.auth.user);
    if (!detail) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Interaction session not found.' });
    }
    return res.json(detail);
  });

  router.get('/products', authenticate, requirePermission('products.view'), (req, res) => {
    const data = analyticsService.getProductIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/zones', authenticate, requirePermission('stores.view'), (req, res) => {
    const data = analyticsService.getStoreZoneIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/digital-twin', authenticate, requirePermission('stores.view'), (req, res) => {
    const data = analyticsService.getDigitalTwinState(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/digital-twin/journeys', authenticate, requirePermission('stores.view'), (req, res) => {
    const data = analyticsService.getDigitalTwinJourneys(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/digital-twin/garment/:idOrEpc', authenticate, requirePermission('stores.view'), (req, res) => {
    const detail = analyticsService.getDigitalTwinGarmentDetail(req.params.idOrEpc, req.auth.user);
    if (!detail) return res.status(404).json({ error: 'NOT_FOUND', message: 'Garment telemetry not found.' });
    return res.json(detail);
  });

  router.put('/digital-twin/trial-rooms/:roomCode', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    const updated = analyticsService.updateTrialRoomStatus(req.params.roomCode, req.body || {});
    if (!updated) return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid trial room code or status.' });
    return res.json(updated);
  });

  router.post('/digital-twin/mirror-interact', authenticate, verifyCsrf, requirePermission('stores.view'), (req, res) => {
    const result = analyticsService.recordTwinMirrorInteraction(req.body || {});
    if (!result) return res.status(404).json({ error: 'NOT_FOUND', message: 'Smart Mirror not found.' });
    return res.json(result);
  });

  router.get('/business-intelligence', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = analyticsService.getBusinessIntelligence(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/bi-workspace', authenticate, requirePermission('analytics.view'), (req, res) => {
    const data = analyticsService.getPowerBiWorkspaceData(req.query, req.auth.user);
    res.json(data);
  });

  router.get('/drill/:entityType/:entityId', authenticate, requirePermission('analytics.view'), (req, res) => {
    const detail = analyticsService.getBiDrillThrough(req.params.entityType, req.params.entityId, req.query, req.auth.user);
    if (!detail) {
      return res.status(400).json({ error: 'INVALID_DRILL_TYPE', message: 'Unsupported drill-through entity type.' });
    }
    return res.json(detail);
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

  router.get('/ai-intelligence', authenticate, requirePermission('analytics.view'), (req, res) => {
    res.json(aiService.getAiStoreIntelligence(req.query));
  });

  router.post('/ai-intelligence/ask', authenticate, verifyCsrf, requirePermission('analytics.view'), (req, res) => {
    const { question = '', filters = {} } = req.body || {};
    res.json(aiService.askStoreAssistant(question, filters));
  });

  return router;
}
