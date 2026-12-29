import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ensureAsyncDb } from '../db/connection.js';

function isValidApiKey(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const scanIntentSchema = z.object({
  mode: z.enum(['register', 'identify']),
  productId: z.coerce.number().int().positive().nullable().optional(),
  ttlSec: z.coerce.number().int().min(1).max(180).optional(),
});

const uidScanSchema = z.object({
  uid: z.string().trim().min(4).max(64),
  deviceId: z.string().trim().max(64).optional(),
  trigger: z.enum(['button', 'auto', 'manual']).optional(),
  requestId: z.string().trim().min(4).max(128).optional(),
  intentId: z.string().trim().min(4).max(128).optional(),
});

const assignConfirmSchema = z.object({
  intentId: z.string().trim().min(4).max(128).nullable().optional(),
  productId: z.coerce.number().int().positive(),
  uid: z.string().trim().min(4).max(64),
});

const heartbeatSchema = z.object({
  deviceId: z.string().trim().max(64).optional(),
  rc522Connected: z.boolean().optional(),
  rssi: z.number().finite().optional(),
});

export function createHardwareUidRoutes({ db, config, authMiddleware, hardwareUidService }) {
  const adb = ensureAsyncDb(db);
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  // Browser: start a session-scoped scan intent (register or identify)
  router.post('/scan-intent', authenticate, verifyCsrf, (req, res, next) => {
    try {
      const data = scanIntentSchema.parse(req.body);
      const requiredPerm = data.mode === 'register' ? 'products.manage' : 'products.view';
      return requirePermission(requiredPerm)(req, res, async () => {
        try {
          const intent = await hardwareUidService.startScanIntent({
            sessionId: req.auth.session.id,
            userId: req.auth.user.id,
            mode: data.mode,
            productId: data.productId ?? null,
            ttlSec: data.ttlSec ?? 60,
          });
          return res.status(201).json({ intent });
        } catch (err) {
          return next(err);
        }
      });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.code || 'REQUEST_ERROR', message: err.message });
      }
      return next(err);
    }
  });

  // Browser: check active scan intent / fallback result for current session
  router.get('/scan-intent/active', authenticate, requirePermission('products.view'), (req, res) => {
    const state = hardwareUidService.getActiveIntent(req.auth.session.id);
    return res.json(state);
  });

  // Browser: cancel active scan intent for current session
  router.delete('/scan-intent/:intentId', authenticate, verifyCsrf, requirePermission('products.view'), (req, res) => {
    const cancelled = hardwareUidService.cancelScanIntent({
      intentId: req.params.intentId,
      sessionId: req.auth.session.id,
    });
    return res.json({ ok: true, cancelled });
  });

  // Browser: list assigned RC522 UIDs
  router.get('/uids', authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const items = await adb.all(`
        SELECT h.*, p.name AS product_name, p.sku AS product_sku
        FROM hardware_rfid_uids h
        JOIN products p ON p.id = h.product_id
        WHERE h.status = 'assigned' AND p.deleted_at IS NULL
        ORDER BY h.assigned_at DESC
      `);
      return res.json({ items });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.code || 'REQUEST_ERROR', message: err.message });
      }
      return next(err);
    }
  });

  // Browser: unassign RC522 UID from product
  router.delete('/uids/product/:productId', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const retiredCount = await hardwareUidService.unassignProductUid({
        productId: req.params.productId,
        actorUserId: req.auth.user.id,
      });
      return res.json({ ok: true, retiredCount });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.code || 'REQUEST_ERROR', message: err.message });
      }
      return next(err);
    }
  });

  // Browser: confirm detected RFID UID assignment to product
  router.post('/assign-confirm', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const parsed = assignConfirmSchema.parse(req.body || {});
      const result = await hardwareUidService.confirmHardwareAssignment({
        intentId: parsed.intentId ?? null,
        productId: parsed.productId,
        uid: parsed.uid,
        sessionId: req.auth.session.id,
        userId: req.auth.user.id,
      });
      return res.json(result);
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.code || 'REQUEST_ERROR', message: err.message });
      }
      return next(err);
    }
  });

  // ESP32 Hardware: poll for active scan command (strict manual scan control)
  router.get('/device-command', (req, res, next) => {
    const apiKey = req.get('x-rfid-api-key');
    if (isValidApiKey(apiKey, config.rfidApiKey)) {
      return res.json(hardwareUidService.getDeviceScanCommand());
    }
    return authenticate(req, res, () =>
      requirePermission('rfid.ingest')(req, res, () => res.json(hardwareUidService.getDeviceScanCommand()))
    );
  });

  // ESP32 Hardware: submit scanned RC522 UID (authenticated via X-RFID-API-Key or logged-in rfid.ingest)
  router.post('/uid-scan', (req, res, next) => {
    const apiKey = req.get('x-rfid-api-key');
    const handleScan = async () => {
      try {
        const parsed = uidScanSchema.parse(req.body);
        const result = await hardwareUidService.processHardwareUidScan(parsed);
        const httpStatus = result.ok
          ? 200
          : result.status === 'conflict' || result.status === 'no_active_intent'
            ? 409
            : result.status === 'not_found'
              ? 404
              : 400;
        return res.status(httpStatus).json(result);
      } catch (err) {
        return next(err);
      }
    };

    if (isValidApiKey(apiKey, config.rfidApiKey)) {
      return handleScan();
    }

    return authenticate(req, res, () =>
      verifyCsrf(req, res, () => requirePermission('rfid.ingest')(req, res, handleScan))
    );
  });

  // Browser: live physical ESP32 + RC522 hardware feed (strictly separate from UHF EPC analytics)
  router.get('/live-feed', authenticate, requirePermission('rfid.view'), async (req, res, next) => {
    try {
      const limit = Number(req.query.limit || 20);
      const feed = await hardwareUidService.getLiveHardwareFeed({ limit });
      return res.json(feed);
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.code || 'REQUEST_ERROR', message: err.message });
      }
      return next(err);
    }
  });

  // ESP32 Hardware: periodic heartbeat + server health check + active scan command
  router.post('/heartbeat', (req, res, next) => {
    const apiKey = req.get('x-rfid-api-key');
    const handleHeartbeat = () => {
      try {
        const parsed = heartbeatSchema.parse(req.body || {});
        const hb = hardwareUidService.recordHeartbeat(parsed);
        return res.json({
          ok: true,
          ...hb,
          activeIntent: hardwareUidService.getDeviceScanCommand(),
        });
      } catch (err) {
        return next(err);
      }
    };

    if (isValidApiKey(apiKey, config.rfidApiKey)) {
      return handleHeartbeat();
    }

    return authenticate(req, res, () =>
      verifyCsrf(req, res, () => requirePermission('rfid.ingest')(req, res, handleHeartbeat))
    );
  });

  // ESP32 Hardware: lightweight health ping
  router.get('/health', (req, res) => {
    res.json({
      ok: true,
      service: 'stylehub-rc522-uid',
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
