import { Router } from 'express';

export function createPosRoutes({ authMiddleware, posService }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  router.get('/status', authenticate, requirePermission('dashboard.view'), (_req, res) => {
    res.json(posService.getStatus());
  });

  router.put('/config', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const status = posService.updateConfig(req.body || {}, {
      id: req.auth.user.id,
      email: req.auth.user.email,
      ip: req.ip,
    });
    res.json(status);
  });

  router.post('/sync', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const result = posService.runSync({
      id: req.auth.user.id,
      email: req.auth.user.email,
      ip: req.ip,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.put('/transactions/:id/map', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const result = posService.mapTransaction(req.params.id, req.body || {}, {
      id: req.auth.user.id,
      email: req.auth.user.email,
      ip: req.ip,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/webhook', (req, res) => {
    const secret = req.get('x-pos-webhook-secret');
    if (posService.verifyWebhookSecret(secret)) {
      const payload = Array.isArray(req.body?.transactions) ? req.body.transactions : req.body;
      const result = posService.ingestWebhookTransactions(payload, {});
      return res.status(201).json(result);
    }
    return authenticate(req, res, () =>
      verifyCsrf(req, res, () =>
        requirePermission('settings.manage')(req, res, () => {
          const payload = Array.isArray(req.body?.transactions) ? req.body.transactions : req.body;
          const result = posService.ingestWebhookTransactions(payload, {
            id: req.auth.user.id,
            email: req.auth.user.email,
          });
          return res.status(201).json(result);
        })
      )
    );
  });

  return router;
}
