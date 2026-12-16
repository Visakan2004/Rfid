import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAsyncDatabase } from './connection.js';
import { runAsyncMigrations } from './migrate.js';
import { config } from '../config.js';
import { importStyleHubMasterCatalogue } from '../services/masterCatalogueImportService.js';

const __filename = fileURLToPath(import.meta.url);

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const fileArgIdx = process.argv.indexOf('--file');
  const filePath = fileArgIdx >= 0 ? process.argv[fileArgIdx + 1] : process.argv[2];
  if (!filePath) {
    console.error('Usage: node server/db/importMasterCatalogue.js --file <path-to-StyleHub_Master_Dataset.xlsx>');
    process.exit(1);
  }
  const db = openAsyncDatabase(config);
  try {
    await runAsyncMigrations(db);
    const stats = await importStyleHubMasterCatalogue(db, filePath);
    console.log('Phase A import complete:', JSON.stringify(stats, null, 2));
  } finally {
    await db.close();
  }
}
