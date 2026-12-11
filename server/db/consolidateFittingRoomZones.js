import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, withTransaction } from './connection.js';
import { runMigrations } from './migrate.js';
import { config } from '../config.js';

export function consolidateDuplicateFittingRoomInDb(db) {
  const z03 = db.prepare(`SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z03' AND deleted_at IS NULL`).get();
  const z04 = db.prepare(`SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL`).get();
  if (!z03 || !z04) return { remappedEvents: 0, remappedSessions: 0 };

  return withTransaction(db, () => {
    const remappedEvents = db.prepare(`UPDATE rfid_events SET store_zone_id = ? WHERE store_zone_id = ?`).run(z04.id, z03.id).changes;
    const remappedSessions = db.prepare(`UPDATE interaction_sessions SET store_zone_id = ? WHERE store_zone_id = ?`).run(z04.id, z03.id).changes;
    db.prepare(`UPDATE interaction_sessions SET previous_zone_id = ? WHERE previous_zone_id = ?`).run(z04.id, z03.id);
    db.prepare(`UPDATE signal_loss_events SET store_zone_id = ? WHERE store_zone_id = ?`).run(z04.id, z03.id);
    db.prepare(`UPDATE rfid_readers SET store_zone_id = ? WHERE store_zone_id = ?`).run(z04.id, z03.id);

    // Move any reader_zone_assignments from Z03 onto Z04 without duplicating primary key
    const rzaRows = db.prepare(`SELECT reader_id, priority FROM reader_zone_assignments WHERE store_zone_id = ?`).all(z03.id);
    const ins = db.prepare(`INSERT OR IGNORE INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active) VALUES (?, ?, ?, 1)`);
    for (const r of rzaRows) ins.run(r.reader_id, z04.id, r.priority);
    db.prepare(`DELETE FROM reader_zone_assignments WHERE store_zone_id = ?`).run(z03.id);

    return { remappedEvents, remappedSessions };
  });
}

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const db = openDatabase(config.dbPath);
  try {
    runMigrations(db);
    const res = consolidateDuplicateFittingRoomInDb(db);
    console.log('Zone consolidation complete:', JSON.stringify(res));
  } finally {
    db.close();
  }
}
