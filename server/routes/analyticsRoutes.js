import { Router } from 'express';
import { recalculateAllSessions, recalculateAllSessionsAsync } from '../services/sessionizationService.js';
import { recordAudit } from '../services/auditService.js';
import { createAiIntelligenceService } from '../services/aiIntelligenceService.js';

export function createAnalyticsRoutes({ db, authMiddleware, analyticsService, overheadRfidService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const aiService = createAiIntelligenceService(db);

  router.get('/executive', authenticate, requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getExecutiveDashboard(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/interactions', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getInteractionAnalytics(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/sessions/:id', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const detail = await analyticsService.getSessionDetail(Number(req.params.id), req.auth.user);
      if (!detail) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Interaction session not found.' });
      }
      return res.json(detail);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/products', authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getProductIntelligence(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/zones', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getStoreZoneIntelligence(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/digital-twin', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getDigitalTwinState(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/digital-twin/journeys', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getDigitalTwinJourneys(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/digital-twin/garment/:idOrEpc', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const detail = await analyticsService.getDigitalTwinGarmentDetail(req.params.idOrEpc, req.auth.user);
      if (!detail) return res.status(404).json({ error: 'NOT_FOUND', message: 'Garment telemetry not found.' });
      return res.json(detail);
    } catch (err) {
      return next(err);
    }
  });

  router.put('/digital-twin/trial-rooms/:roomCode', authenticate, verifyCsrf, requirePermission('rfid.manage'), async (req, res, next) => {
    try {
      const updated = await analyticsService.updateTrialRoomStatus(req.params.roomCode, req.body || {});
      if (!updated) return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid trial room code or status.' });
      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/digital-twin/mirror-interact', authenticate, verifyCsrf, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const result = await analyticsService.recordTwinMirrorInteraction(req.body || {});
      if (!result) return res.status(404).json({ error: 'NOT_FOUND', message: 'Smart Mirror not found.' });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/business-intelligence', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getBusinessIntelligence(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi-workspace', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const data = await analyticsService.getPowerBiWorkspaceData(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/drill/:entityType/:entityId', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const detail = await analyticsService.getBiDrillThrough(req.params.entityType, req.params.entityId, req.query, req.auth.user);
      if (!detail) {
        return res.status(400).json({ error: 'INVALID_DRILL_TYPE', message: 'Unsupported drill-through entity type.' });
      }
      return res.json(detail);
    } catch (err) {
      return next(err);
    }
  });

  // Overhead RFID Intelligence (i-TEK SkaniXa ZX-OH reference)
  router.get('/overhead', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const data = await overheadRfidService.getOverheadAnalytics(req.query, req.auth.user);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post('/overhead/simulation', authenticate, verifyCsrf, requirePermission('rfid.ingest'), async (req, res, next) => {
    try {
      const result = await overheadRfidService.toggleSimulation(req.body || {});
      await recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'overhead.simulation_updated',
        resourceType: 'overhead_rfid',
        ipAddress: req.ip,
        metadata: result,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/overhead/ingest', authenticate, verifyCsrf, requirePermission('rfid.ingest'), async (req, res, next) => {
    try {
      const result = await overheadRfidService.ingestLiveEvent(req.body || {});
      if (!result.accepted) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: result.reason });
      }
      return res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/recalculate-sessions', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const summary = await recalculateAllSessionsAsync(db);
      await recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'analytics.sessions_recalculated',
        resourceType: 'interaction_sessions',
        ipAddress: req.ip,
        metadata: summary,
      });
      res.json({ ok: true, summary });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai-intelligence', authenticate, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      res.json(await aiService.getAiStoreIntelligence(req.query));
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai-intelligence/ask', authenticate, verifyCsrf, requirePermission('analytics.view'), async (req, res, next) => {
    try {
      const { question = '', filters = {} } = req.body || {};
      res.json(await aiService.askStoreAssistant(question, filters));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
