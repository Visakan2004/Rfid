import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrate.js';
import { config } from '../config.js';
import { importPhaseBHistoricalData } from '../services/phaseBHistoricalImportService.js';

const __filename = fileURLToPath(import.meta.url);

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const fileArgIdx = process.argv.indexOf('--file');
  const filePath = fileArgIdx >= 0 ? process.argv[fileArgIdx + 1] : process.argv[2];
  if (!filePath) {
    console.error('Usage: node server/db/importPhaseBHistorical.js --file <path-to-StyleHub_Master_Dataset.xlsx>');
    process.exit(1);
  }
  const db = openDatabase(config.dbPath);
  try {
    runMigrations(db);
    const stats = await importPhaseBHistoricalData(db, filePath);
    console.log('Phase B historical import complete:', JSON.stringify(stats, null, 2));
  } finally {
    db.close();
  }
}
