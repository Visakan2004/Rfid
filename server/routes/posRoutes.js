import { Router } from 'express';

export function createPosRoutes({ authMiddleware, posService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  router.get('/status', authenticate, requirePermission('dashboard.view'), async (_req, res, next) => {
    try {
      res.json(await posService.getStatus());
    } catch (err) {
      next(err);
    }
  });

  router.put('/config', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const status = await posService.updateConfig(req.body || {}, {
        id: req.auth.user.id,
        email: req.auth.user.email,
        ip: req.ip,
      });
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post('/sync', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const result = await posService.runSync({
        id: req.auth.user.id,
        email: req.auth.user.email,
        ip: req.ip,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.put('/transactions/:id/map', authenticate, verifyCsrf, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const result = await posService.mapTransaction(req.params.id, req.body || {}, {
        id: req.auth.user.id,
        email: req.auth.user.email,
        ip: req.ip,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/webhook', async (req, res, next) => {
    try {
      const secret = req.get('x-pos-webhook-secret');
      if (await posService.verifyWebhookSecret(secret)) {
        const payload = Array.isArray(req.body?.transactions) ? req.body.transactions : req.body;
        const result = await posService.ingestWebhookTransactions(payload, {});
        return res.status(201).json(result);
      }
      return authenticate(req, res, () =>
        verifyCsrf(req, res, () =>
          requirePermission('settings.manage')(req, res, async () => {
            try {
              const payload = Array.isArray(req.body?.transactions) ? req.body.transactions : req.body;
              const result = await posService.ingestWebhookTransactions(payload, {
                id: req.auth.user.id,
                email: req.auth.user.email,
              });
              return res.status(201).json(result);
            } catch (err) {
              return next(err);
            }
          })
        )
      );
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
