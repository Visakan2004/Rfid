import http from 'node:http';
import { config } from './config.js';
import { createLogger } from './logger.js';
import { openAsyncDatabase } from './db/connection.js';
import { runAsyncMigrations } from './db/migrate.js';
import { seedDemoRetailData } from './db/seed.js';
import { createApp } from './app.js';
import { createWsService } from './services/wsService.js';
import { createAuthService } from './services/authService.js';
import { provisionInitialAdmin } from './services/adminBootstrapService.js';

const logger = createLogger(config.logLevel);
let db = null;
let server = null;
let wsService = null;
let simulationService = null;
let backupService = null;
let healthInterval = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down gracefully`);
  if (healthInterval) clearInterval(healthInterval);
  try {
    backupService?.stopScheduledBackups();
  } catch {
    // ignore cleanup error
  }
  try {
    simulationService?.shutdown();
  } catch {
    // ignore cleanup error
  }
  try {
    wsService?.close();
  } catch {
    // ignore cleanup error
  }

  const closeDbAndExit = async (code = 0) => {
    try {
      if (db) await db.close();
    } catch (err) {
      logger.error('Database close failed during shutdown', { message: err?.message });
    }
    process.exit(code);
  };

  if (server && server.listening) {
    server.close(() => {
      closeDbAndExit(0);
    });
  } else {
    await closeDbAndExit(0);
  }
}

process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

try {
  db = await openAsyncDatabase(config);
  if (typeof db.ensureConnectionReady === 'function') {
    await db.ensureConnectionReady({ retries: 3, delayMs: 2000, logger });
  }
  await runAsyncMigrations(db);
  if (db.dialect !== 'postgres') {
    seedDemoRetailData(db.raw || db);
  }
  await provisionInitialAdmin(db, { logger });

  server = http.createServer();
  const authService = createAuthService(db, config, logger);
  wsService = createWsService(server, authService, logger);
  const appBundle = createApp({ db, config, logger, wsService });
  simulationService = appBundle.simulationService;
  backupService = appBundle.backupService;

  server.on('request', appBundle.app);
  backupService.startScheduledBackups();

  // Periodic reader health evaluation (every 60s)
  healthInterval = setInterval(async () => {
    try {
      await appBundle.rfidService.evaluateReaderHealth();
    } catch (err) {
      logger.error('Reader health check failed', { message: err.message });
    }
  }, 60 * 1000);

  server.listen(config.port, () => {
    logger.info(`RFID Analytics Server listening on http://localhost:${config.port}`, {
      env: config.nodeEnv,
      dbClient: db.dialect,
    });
  });
} catch (err) {
  logger.error('Fatal server startup error', { message: err?.message || 'Startup failed' });
  try {
    if (db) await db.close();
  } catch {
    // ignore cleanup error
  }
  process.exit(1);
}
