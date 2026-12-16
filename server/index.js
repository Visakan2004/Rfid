import http from 'node:http';
import { config } from './config.js';
import { createLogger } from './logger.js';
import { openDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { seedDemoRetailData } from './db/seed.js';
import { createApp } from './app.js';
import { createWsService } from './services/wsService.js';
import { createAuthService } from './services/authService.js';
import { provisionInitialAdmin } from './services/adminBootstrapService.js';

const logger = createLogger(config.logLevel);
const db = openDatabase(config.dbPath);

runMigrations(db);
seedDemoRetailData(db);
provisionInitialAdmin(db, { logger });

const server = http.createServer();
const authService = createAuthService(db, config, logger);
const wsService = createWsService(server, authService, logger);
const { app, rfidService, simulationService, backupService } = createApp({ db, config, logger, wsService });

server.on('request', app);

backupService.startScheduledBackups();

// Periodic reader health evaluation (every 60s)
const healthInterval = setInterval(() => {
  try {
    rfidService.evaluateReaderHealth();
  } catch (err) {
    logger.error('Reader health check failed', { message: err.message });
  }
}, 60 * 1000);

server.listen(config.port, () => {
  logger.info(`RFID Analytics Server listening on http://localhost:${config.port}`, {
    env: config.nodeEnv,
  });
});

function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully`);
  clearInterval(healthInterval);
  backupService.stopScheduledBackups();
  simulationService.shutdown();
  wsService.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
