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
import { createSimulationService } from './services/simulationService.js';
import { createPhysicalAdapterService } from './services/physicalAdapterService.js';
import { createAnalyticsService } from './services/analyticsService.js';
import { createOverheadRfidService } from './services/overheadRfidService.js';
import { createReportService } from './services/reportService.js';
import { createPosIntegrationService } from './services/posIntegrationService.js';
import { createRfidRoutes } from './routes/rfidRoutes.js';
import { createAnalyticsRoutes } from './routes/analyticsRoutes.js';
import { createProductStoreRoutes } from './routes/productStoreRoutes.js';
import { createReportRoutes } from './routes/reportRoutes.js';
import { createPosRoutes } from './routes/posRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createSettingsRoutes } from './routes/settingsRoutes.js';
import { createDatasetService } from './services/datasetService.js';
import { createDatasetRoutes } from './routes/datasetRoutes.js';
import { createHardwareUidService } from './services/hardwareUidService.js';
import { createHardwareUidRoutes } from './routes/hardwareUidRoutes.js';
import { createSupabaseStorageService } from './services/supabaseStorageService.js';
import { createBackupService } from './services/backupService.js';

export function createApp({
  db,
  config,
  logger,
  wsService = null,
  storageService: customStorageService = null,
  readiness = { ready: true, error: null },
}) {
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
  const ingestRateLimiter = createRateLimiter({
    maxRequests: 600,
    windowMs: 60 * 1000,
    keyFn: (req) => `${req.ip || 'unknown'}:rfid-ingest`,
  });
  const exportRateLimiter = createRateLimiter({
    maxRequests: 40,
    windowMs: 60 * 1000,
    keyFn: (req) => `${req.ip || 'unknown'}:report-export`,
  });

  const rfidService = createRfidService(db, { wsService, logger });
  const simulationService = createSimulationService(db, { rfidService, wsService, logger });
  const physicalAdapterService = createPhysicalAdapterService(db, { rfidService });
  const analyticsService = createAnalyticsService(db);
  const overheadRfidService = createOverheadRfidService(db);
  const reportService = createReportService(db, analyticsService, overheadRfidService);
  const posService = createPosIntegrationService(db);
  const datasetService = createDatasetService(db, logger);
  const hardwareUidService = createHardwareUidService(db, { wsService, logger });
  const storageService = customStorageService || createSupabaseStorageService({ config, logger });
  const backupService = createBackupService({ db, config, storageService, logger });

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'rfid-interaction-analytics',
      dbReady: Boolean(readiness?.ready),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/ready', (req, res) => {
    if (readiness?.ready) {
      return res.json({
        status: 'ready',
        service: 'rfid-interaction-analytics',
        dbReady: true,
        dialect: db?.dialect || config.dbClient,
        timestamp: new Date().toISOString(),
      });
    }
    return res.status(503).json({
      status: 'not_ready',
      service: 'rfid-interaction-analytics',
      dbReady: false,
      message: readiness?.error ? 'Database initialization failed.' : 'Database initialization in progress.',
      timestamp: new Date().toISOString(),
    });
  });

  // Block database-dependent API routes until database initialization completes
  app.use('/api', (req, res, next) => {
    if (readiness?.ready) return next();
    return res.status(503).json({
      error: 'SERVICE_UNAVAILABLE',
      message: 'Service is starting up and waiting for database readiness. Please retry shortly.',
    });
  });

  app.use('/api/auth', createAuthRoutes({ authService, authMiddleware, loginRateLimiter, config }));
  app.use('/api/rfid/ingest', ingestRateLimiter);
  app.use('/api/rfid/physical/ingest', ingestRateLimiter);
  app.use('/api/rfid/hardware/uid-scan', ingestRateLimiter);
  app.use('/api/rfid/hardware', createHardwareUidRoutes({ db, config, authMiddleware, hardwareUidService }));
  app.use('/api/rfid', createRfidRoutes({ db, config, authMiddleware, rfidService, simulationService, physicalAdapterService }));
  app.use('/api/analytics', createAnalyticsRoutes({ db, authMiddleware, analyticsService, overheadRfidService }));
  app.use('/api/catalog', createProductStoreRoutes({ db, config, authMiddleware, storageService }));
  app.use('/api/reports/export', exportRateLimiter);
  app.use('/api/reports', createReportRoutes({ db, config, authMiddleware, reportService, storageService }));
  app.use('/api/admin', createAdminRoutes({ db, authService, authMiddleware, backupService }));
  app.use('/api/pos', createPosRoutes({ authMiddleware, posService }));
  app.use('/api/datasets', createDatasetRoutes({ db, config, authMiddleware, datasetService, storageService }));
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

  return { app, authService, authMiddleware, rfidService, simulationService, physicalAdapterService, analyticsService, overheadRfidService, reportService, backupService };
}
