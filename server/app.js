import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { createAuthService } from './services/authService.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createErrorHandler } from './middleware/errorHandler.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createRfidService } from './services/rfidService.js';
import { createAnalyticsService } from './services/analyticsService.js';
import { createOverheadRfidService } from './services/overheadRfidService.js';
import { createReportService } from './services/reportService.js';
import { createRfidRoutes } from './routes/rfidRoutes.js';
import { createAnalyticsRoutes } from './routes/analyticsRoutes.js';
import { createProductStoreRoutes } from './routes/productStoreRoutes.js';
import { createReportRoutes } from './routes/reportRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createSettingsRoutes } from './routes/settingsRoutes.js';

export function createApp({ db, config, logger, wsService = null }) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: config.isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'", 'ws:', 'wss:'],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: false, limit: '4mb' }));
  app.use(cookieParser());

  fs.mkdirSync(config.uploadDir, { recursive: true });
  app.use('/uploads', express.static(config.uploadDir, { maxAge: '1d' }));
  const publicImagesDir = path.join(config.rootDir, 'public', 'images');
  if (fs.existsSync(publicImagesDir)) {
    app.use('/images', express.static(publicImagesDir, { maxAge: '1d' }));
  }

  const authService = createAuthService(db, config, logger);
  const authMiddleware = createAuthMiddleware(authService, config);
  const loginRateLimiter = createRateLimiter({
    maxRequests: config.loginRateLimitMax,
    windowMs: config.loginRateLimitWindowMin * 60 * 1000,
    keyFn: (req) => `${req.ip || 'unknown'}:${req.path}`,
  });

  const rfidService = createRfidService(db, { wsService, logger });
  const analyticsService = createAnalyticsService(db);
  const overheadRfidService = createOverheadRfidService(db);
  const reportService = createReportService(db, analyticsService, overheadRfidService);

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'rfid-interaction-analytics',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRoutes({ authService, authMiddleware, loginRateLimiter, config }));
  app.use('/api/rfid', createRfidRoutes({ db, config, authMiddleware, rfidService }));
  app.use('/api/analytics', createAnalyticsRoutes({ db, authMiddleware, analyticsService, overheadRfidService }));
  app.use('/api/catalog', createProductStoreRoutes({ db, config, authMiddleware }));
  app.use('/api/reports', createReportRoutes({ db, authMiddleware, reportService }));
  app.use('/api/admin', createAdminRoutes({ db, authService, authMiddleware }));
  app.use('/api', createSettingsRoutes({ db, authMiddleware }));

  const distDir = path.join(config.rootDir, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/uploads\/|\/images\/|\/ws).*/, (req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  app.use(createErrorHandler(logger, config.isProduction));

  return { app, authService, authMiddleware, rfidService, analyticsService, overheadRfidService, reportService };
}
