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
const readiness = { ready: false, error: null };
let db = null;
let server = null;
let wsService = null;
let simulationService = null;
let backupService = null;
let healthInterval = null;
let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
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
      closeDbAndExit(exitCode);
    });
  } else {
    await closeDbAndExit(exitCode);
  }
}

process.on('SIGINT', () => {
  shutdown('SIGINT', 0);
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM', 0);
});

try {
  logger.info('Starting StyleHub RFID Analytics server', {
    env: config.nodeEnv,
    port: config.port,
    dbClient: config.dbClient,
  });

  db = await openAsyncDatabase(config);
  server = http.createServer();
  const authService = createAuthService(db, config, logger);
  wsService = createWsService(server, authService, logger);
  const appBundle = createApp({ db, config, logger, wsService, readiness });
  simulationService = appBundle.simulationService;
  backupService = appBundle.backupService;

  server.on('request', appBundle.app);

  // Bind HTTP port immediately so Render health checks (/api/health) succeed while DB initializes
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '0.0.0.0', () => {
      server.removeListener('error', reject);
      logger.info(`RFID Analytics Server listening on http://0.0.0.0:${config.port}`, {
        env: config.nodeEnv,
        dbClient: db.dialect,
      });
      resolve();
    });
  });

  if (typeof db.ensureConnectionReady === 'function') {
    await db.ensureConnectionReady({ retries: 3, delayMs: 2000, logger });
  }
  await runAsyncMigrations(db);
  if (db.dialect !== 'postgres') {
    seedDemoRetailData(db.raw || db);
  }
  await provisionInitialAdmin(db, { logger });

  readiness.ready = true;
  logger.info('Database initialization complete; API is ready', { dbClient: db.dialect });

  backupService.startScheduledBackups();

  // Periodic reader health evaluation (every 60s)
  healthInterval = setInterval(async () => {
    try {
      await appBundle.rfidService.evaluateReaderHealth();
    } catch (err) {
      logger.error('Reader health check failed', { message: err.message });
    }
  }, 60 * 1000);
} catch (err) {
  readiness.ready = false;
  readiness.error = err?.message || 'Startup failed';
  logger.error('Fatal server startup error', { message: readiness.error });
  await shutdown('STARTUP_FAILURE', 1);
}
