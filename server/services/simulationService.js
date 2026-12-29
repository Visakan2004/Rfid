import crypto from 'node:crypto';
import { ensureAsyncDb, withTransaction } from '../db/connection.js';
import { getSessionizationRules, processEventIntoSession } from './sessionizationService.js';

export const LOGICAL_ZONES_SPEC = [
  { code: 'Z01', name: "Men's Section", zoneType: 'display', departmentFocus: 'men', x: 0, y: 0, w: 2, h: 2, desc: "StyleHub Men's Wear display and RFID tracking zone." },
  { code: 'Z02', name: "Women's Section", zoneType: 'display', departmentFocus: 'women', x: 2, y: 0, w: 2, h: 2, desc: "StyleHub Women's Wear display and RFID tracking zone." },
  { code: 'Z03', name: "Men's Fitting Room", zoneType: 'fitting_room', departmentFocus: 'men', x: 0, y: 2, w: 2, h: 2, desc: "StyleHub Men's fitting suites with RFID detection." },
  { code: 'Z04', name: 'Fitting Room', zoneType: 'fitting_room', departmentFocus: 'women', x: 2, y: 2, w: 2, h: 2, desc: 'StyleHub fitting suites and try-on RFID zone.' },
  { code: 'Z05', name: 'Premium Display', zoneType: 'promotional', departmentFocus: 'all', x: 4, y: 0, w: 2, h: 2, desc: 'StyleHub curated premium fashion showcase.' },
  { code: 'Z06', name: 'Sales / Billing', zoneType: 'checkout', departmentFocus: 'all', x: 4, y: 2, w: 2, h: 2, desc: 'StyleHub POS billing and checkout counter.' },
  { code: 'Z07', name: "Boys' Section", zoneType: 'display', departmentFocus: 'boys', x: 0, y: 4, w: 2, h: 2, desc: "StyleHub Boys' Wear apparel display zone." },
  { code: 'Z08', name: "Girls' Section", zoneType: 'display', departmentFocus: 'girls', x: 2, y: 4, w: 2, h: 2, desc: "StyleHub Girls' Wear apparel display zone." },
  { code: 'Z09', name: 'Baby Section', zoneType: 'display', departmentFocus: 'baby', x: 4, y: 4, w: 2, h: 2, desc: 'StyleHub Baby & Infant apparel display zone.' },
  { code: 'Z10', name: 'Smart Mirror Zone', zoneType: 'fitting_room', departmentFocus: 'all', x: 6, y: 2, w: 2, h: 2, desc: 'Interactive RFID Smart Mirror fitting room zone.' },
  { code: 'Z11', name: 'Stockroom', zoneType: 'storage', departmentFocus: 'all', x: 6, y: 0, w: 2, h: 2, desc: 'StyleHub back-of-house stockroom and inventory staging.' },
];

export const VIRTUAL_READERS_SPEC = [
  {
    code: 'VR-01',
    name: "Virtual Reader 01 — Men's Floor & Fitting",
    primaryZoneCode: 'Z01',
    assignedZoneCodes: ['Z01', 'Z03'],
    ip: '10.99.0.11',
  },
  {
    code: 'VR-02',
    name: "Virtual Reader 02 — Women's Floor & Fitting",
    primaryZoneCode: 'Z02',
    assignedZoneCodes: ['Z02', 'Z04'],
    ip: '10.99.0.12',
  },
  {
    code: 'VR-03',
    name: 'Virtual Reader 03 — Premium & Cross-Display',
    primaryZoneCode: 'Z05',
    assignedZoneCodes: ['Z05', 'Z01', 'Z02'],
    ip: '10.99.0.13',
  },
  {
    code: 'VR-04',
    name: 'Virtual Reader 04 — Billing & Exit Portal',
    primaryZoneCode: 'Z06',
    assignedZoneCodes: ['Z06', 'Z05'],
    ip: '10.99.0.14',
  },
];

export const SIMULATION_SCENARIOS = [
  { id: 'normal_retail', label: 'Normal Retail', description: 'Balanced browse, fitting-room, return-to-rack, and POS-confirmed sales across all 6 zones.' },
  { id: 'high_activity', label: 'High Activity', description: 'Peak weekend traffic burst across Men’s, Women’s, and Premium displays.' },
  { id: 'low_activity', label: 'Low Activity', description: 'Quiet off-peak store period with sparse display interactions.' },
  { id: 'fitting_room_interaction', label: 'Fitting-Room Interaction', description: 'Garments carried from Display into Men’s/Women’s Fitting Rooms (TRIED).' },
  { id: 'sale_confirmation', label: 'Sale Confirmation', description: 'Garments routed to Sales / Billing with POS transaction confirmation (SOLD).' },
  { id: 'return_to_rack', label: 'Return to Rack', description: 'Garments moved from Fitting Room/Billing back to Display racks after threshold (RETURNED).' },
  { id: 'unclassified_movement', label: 'Unclassified Movement', description: 'Brief or incomplete display movements lacking fitting-room or POS evidence (UNCLASSIFIED).' },
  { id: 'duplicate_reads', label: 'Duplicate Reads', description: 'Rapid repeated EPC pings within duplicate_window_sec to verify burst suppression.' },
  { id: 'missed_reads', label: 'Missed Reads / Signal Loss', description: 'Detection stops beyond signal_loss_threshold_sec to record inferred vs confirmed signal loss.' },
  { id: 'reader_offline', label: 'Reader Offline', description: 'Transitions a selected virtual reader to offline status and emits reader_offline alert telemetry.' },
  { id: 'reader_recovery', label: 'Reader Recovery', description: 'Recovers an offline/disconnected virtual reader back to simulated status and resumes reads.' },
  { id: 'historical_replay', label: 'Historical Replay (30-Day Workbook)', description: 'Replays imported 30-day Skanixa ZX-O & Smart Mirror events sequentially into the live stream without overwriting historical records.' },
];

const WOMEN_GARMENTS = [
  { catSlug: 'dresses', type: 'Cocktail Dress', adj: ['Silk Satin', 'Velvet', 'Draped Crepe', 'Organza', 'Hammered Silk'], styles: ['Evening', 'Cocktail', 'Atelier'] },
  { catSlug: 'dresses', type: 'Midi Dress', adj: ['Tailored Crepe', 'Rib-Knit', 'Pleated Chiffon', 'Linen Wrap', 'Bias Satin'], styles: ['Contemporary', 'Tailored', 'Minimalist'] },
  { catSlug: 'dresses', type: 'Maxi Dress', adj: ['Tiered Georgette', 'Broderie Cotton', 'Silk Chiffon', 'Resort Linen'], styles: ['Resort', 'Evening', 'Bohemian'] },
  { catSlug: 'women-gowns', type: 'Evening Gown', adj: ['Column Velvet', 'Pleated Chiffon', 'Sequin Halter', 'Duchess Satin'], styles: ['Evening', 'Gala', 'Ceremonial'] },
  { catSlug: 'women-tops', type: 'Silk Blouse', adj: ['Charmeuse Cowl', 'Poplin Tie-Neck', 'Georgette Flutter', 'Satin Camisole'], styles: ['Contemporary', 'Tailored', 'Resort'] },
  { catSlug: 'women-shirts', type: 'Button-Down Shirt', adj: ['Crisp Poplin', 'Washed Silk', 'Striped Linen', 'Oversized Oxford'], styles: ['Tailored', 'Minimalist', 'Casual'] },
  { catSlug: 'women-trousers', type: 'Wide-Leg Trousers', adj: ['High-Waist Crepe', 'Pleated Wool', 'Fluid Linen', 'Tailored Twill'], styles: ['Tailored', 'Executive', 'Minimalist'] },
  { catSlug: 'women-jeans', type: 'Denim Jeans', adj: ['High-Rise Wide', 'Straight Selvedge', 'Organic Relaxed', 'Cropped Flare'], styles: ['Casual', 'Contemporary', 'Street'] },
  { catSlug: 'women-skirts', type: 'Midi Skirt', adj: ['Knife-Pleat', 'Bias Satin', 'A-Line Wool', 'Wrap Linen'], styles: ['Contemporary', 'Resort', 'Tailored'] },
  { catSlug: 'women-kurtis', type: 'Kurti', adj: ['Chikankari Chanderi', 'Embroidered Muslin', 'Handblock Cotton', 'Raw Silk'], styles: ['Heritage', 'Festive', 'Casual'] },
  { catSlug: 'women-sarees', type: 'Silk Saree', adj: ['Kanjivaram Zari', 'Banarasi Katan', 'Organza Floral', 'Tussar Handloom'], styles: ['Heritage', 'Ceremonial', 'Festive'] },
  { catSlug: 'women-salwar-suits', type: 'Salwar Suit', adj: ['Anarkali Georgette', 'Straight Silk', 'Chanderi Festive', 'Gotta Patti'], styles: ['Heritage', 'Festive', 'Ceremonial'] },
  { catSlug: 'women-jackets', type: 'Tailored Jacket', adj: ['Cropped Tweed', 'Supple Nappa', 'Double-Breasted Wool', 'Linen Blazer'], styles: ['Tailored', 'Contemporary', 'Evening'] },
];

const MEN_GARMENTS = [
  { catSlug: 'men-shirts', type: 'Dress Shirt', adj: ['Egyptian Oxford', 'Belgian Linen', 'Twill Formal', 'Poplin Slim'], styles: ['Tailored', 'Executive', 'Resort'] },
  { catSlug: 'men-t-shirts', type: 'Crew T-Shirt', adj: ['Supima Heavyweight', 'Mercerized Jersey', 'Pima Slub', 'Organic Cotton'], styles: ['Casual', 'Minimalist', 'Contemporary'] },
  { catSlug: 'men-polo-shirts', type: 'Polo Shirt', adj: ['Mercerized Pique', 'Knit Collar', 'Breathable Cotton', 'Tipped Trim'], styles: ['Casual', 'Resort', 'Contemporary'] },
  { catSlug: 'men-trousers', type: 'Tailored Trousers', adj: ['Super 120s Wool', 'Pleated Worsted', 'Stretch Chino', 'Tropical Linen'], styles: ['Tailored', 'Executive', 'Minimalist'] },
  { catSlug: 'men-jeans', type: 'Selvedge Jeans', adj: ['Raw Indigo', 'Tapered Japanese', 'Washed Slim', 'Organic Straight'], styles: ['Casual', 'Contemporary', 'Heritage'] },
  { catSlug: 'men-jackets', type: 'Outerwear Jacket', adj: ['Italian Suede Bomber', 'Wool Overshirt', 'Field Waxed', 'Harrington Twill'], styles: ['Contemporary', 'Casual', 'Heritage'] },
  { catSlug: 'men-blazers', type: 'Tailored Blazer', adj: ['Hopsack Wool-Silk', 'Unstructured Linen', 'Double-Breasted Flannel', 'Cashmere Blend'], styles: ['Tailored', 'Executive', 'Evening'] },
  { catSlug: 'men-suits', type: 'Two-Piece Suit', adj: ['Super 130s Peak', 'Anthracite Sharkskin', 'Midnight Tuxedo', 'Navy Pinstripe'], styles: ['Executive', 'Evening', 'Tailored'] },
  { catSlug: 'men-traditional-wear', type: 'Bandhgala', adj: ['Textured Silk Jacquard', 'Velvet Ceremonial', 'Handwoven Achkan'], styles: ['Heritage', 'Ceremonial', 'Festive'] },
  { catSlug: 'men-ethnic-wear', type: 'Kurta Set', adj: ['Mulberry Silk', 'Linen Nehru', 'Chikankari Festive', 'Handloom Cotton'], styles: ['Heritage', 'Festive', 'Casual'] },
  { catSlug: 'men-shorts', type: 'Tailored Shorts', adj: ['7-Inch Chino', 'Drawstring Linen', 'Pleated Resort'], styles: ['Resort', 'Casual', 'Minimalist'] },
];

const COLORS = [
  'Midnight Black', 'Warm Ivory', 'Cobalt Blue', 'Emerald Green', 'Burgundy',
  'Sage Green', 'Champagne', 'Charcoal Slate', 'Sky Blue', 'Dusty Rose',
  'Aubergine', 'Terracotta', 'Pearl White', 'Espresso Brown', 'Deep Indigo',
];
const WOMEN_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size'];
const MEN_SIZES = ['S', 'M', 'L', 'XL', 'XXL', '30', '32', '34', '38', '40', '42'];

export function createSeededPrng(seed = 20261127) {
  let state = (Number(seed) || 20261127) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSimulationService(db, { rfidService, wsService = null, logger = null } = {}) {
  const adb = ensureAsyncDb(db);
  const nowUtcExpr =
    adb.dialect === 'postgres'
      ? `to_char(timezone('UTC', NOW()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
  let timer = null;
  let activeRunId = null;

  async function ensureLogicalZonesAndVirtualReadersAsync() {
    const stores = await adb.all('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC');
    if (stores.length === 0) return { stores: [], zonesByStore: {}, virtualReaders: [] };

    const primaryStore = stores[0];
    const singleStoreList = [primaryStore];

    const insertZoneSql = `
      INSERT INTO store_zones (
        store_id, code, name, zone_type, department, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?)
      ON CONFLICT DO NOTHING
    `;
    const updateZoneSql = `
      UPDATE store_zones
      SET name = ?, zone_type = ?, department = ?, is_illustrative_layout = 1, description = ?, is_active = 1, deleted_at = NULL
      WHERE store_id = ? AND code = ?
    `;

    for (const z of LOGICAL_ZONES_SPEC) {
      const dept = ['men', 'women', 'boys', 'girls', 'baby'].includes(z.departmentFocus) ? z.departmentFocus : '';
      await adb.run(insertZoneSql, [primaryStore.id, z.code, z.name, z.zoneType, dept, z.x, z.y, z.w, z.h, z.desc]);
      await adb.run(updateZoneSql, [z.name, z.zoneType, dept, z.desc, primaryStore.id, z.code]);
    }

    const zonesByStore = {};
    const zRows = await adb.all(`
      SELECT * FROM store_zones
      WHERE store_id = ? AND code IN ('Z01','Z02','Z03','Z04','Z05','Z06','Z07','Z08','Z09','Z10','Z11') AND deleted_at IS NULL
      ORDER BY code ASC
    `, [primaryStore.id]);
    zonesByStore[primaryStore.id] = Object.fromEntries(zRows.map((z) => [z.code, z]));

    await adb.run(`
      UPDATE rfid_readers
      SET is_active = 0, deleted_at = COALESCE(deleted_at, ${nowUtcExpr})
      WHERE pipeline = 'synthetic'
        AND reader_code NOT IN ('VR-01', 'VR-02', 'VR-03', 'VR-04', 'ZXO-01', 'ZXO-02', 'ZXO-03', 'Mirror-01', 'Mirror-02', 'Mirror-03')
        AND deleted_at IS NULL
    `);

    const pZones = zonesByStore[primaryStore.id];
    const nowIso = new Date().toISOString();
    const fitZ04Id = pZones?.Z04?.id || null;
    try {
      for (const [rc, rn, mc] of [
        ['TR-01', 'Trial Room 01', 'Mirror-01'],
        ['TR-02', 'Trial Room 02', 'Mirror-02'],
        ['TR-03', 'Trial Room 03', 'Mirror-03'],
      ]) {
        await adb.run(`
          INSERT INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
          VALUES (?, ?, ?, ?, ?, 'Available')
          ON CONFLICT DO NOTHING
        `, [rc, rn, mc, primaryStore.id, fitZ04Id]);
        await adb.run(`
          INSERT INTO rfid_readers (
            reader_code, name, model, store_id, store_zone_id, integration_mode,
            pipeline, is_live_hardware, status, last_heartbeat_at, is_active, config_json
          ) VALUES (?, ?, 'RFID Smart Mirror (SIMULATED)', ?, ?, 'simulator', 'synthetic', 0, 'simulated', ?, 1, ?)
          ON CONFLICT DO NOTHING
        `, [
          mc,
          `RFID Smart Mirror (SIMULATED) — ${rn} (${mc})`,
          primaryStore.id,
          fitZ04Id,
          nowIso,
          JSON.stringify({ assignedZoneLabel: `${rn} (${rc})`, parentTrialRoomCode: rc, parentTrialRoomName: rn, isSimulated: true }),
        ]);
      }
    } catch {
      // Ignore if trial_rooms table is not yet migrated in legacy invocations
    }

    for (const vr of VIRTUAL_READERS_SPEC) {
      const primaryZId = pZones[vr.primaryZoneCode]?.id ?? null;
      await adb.run(`
        INSERT INTO rfid_readers (
          reader_code, name, model, store_id, store_zone_id, ip_address,
          integration_mode, pipeline, is_live_hardware, status, last_heartbeat_at, is_active, config_json
        ) VALUES (?, ?, 'Virtual-RFID-Sim', ?, ?, ?, 'simulator', 'synthetic', 0, 'simulated', ?, 1, ?)
        ON CONFLICT DO NOTHING
      `, [
        vr.code,
        vr.name,
        primaryStore.id,
        primaryZId,
        vr.ip,
        nowIso,
        JSON.stringify({ virtual: true, logicalZones: vr.assignedZoneCodes }),
      ]);
      const rdrRow = await adb.get('SELECT id FROM rfid_readers WHERE reader_code = ?', [vr.code]);
      if (rdrRow) {
        await adb.run(`
          UPDATE rfid_readers
          SET is_active = 1, deleted_at = NULL, pipeline = 'synthetic', integration_mode = 'simulator', is_live_hardware = 0,
              status = CASE WHEN status IN ('online', 'unknown') THEN 'simulated' ELSE status END,
              store_id = COALESCE(store_id, ?),
              store_zone_id = COALESCE(store_zone_id, ?)
          WHERE id = ?
        `, [primaryStore.id, primaryZId, rdrRow.id]);

        const existingAssignsRow = await adb.get('SELECT COUNT(*) AS cnt FROM reader_zone_assignments WHERE reader_id = ?', [rdrRow.id]);
        if (Number(existingAssignsRow?.cnt || 0) === 0) {
          for (let idx = 0; idx < vr.assignedZoneCodes.length; idx += 1) {
            const zCode = vr.assignedZoneCodes[idx];
            const z = zonesByStore[primaryStore.id]?.[zCode];
            if (z) {
              await adb.run(`
                INSERT INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active)
                VALUES (?, ?, ?, 1)
                ON CONFLICT DO NOTHING
              `, [rdrRow.id, z.id, idx + 1]);
            }
          }
        }
      }
    }

    const virtualReaders = await adb.all(`
      SELECT r.*, z.code AS primary_zone_code, z.name AS primary_zone_name
      FROM rfid_readers r
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      WHERE r.deleted_at IS NULL AND r.pipeline = 'synthetic' AND r.reader_code IN ('VR-01','VR-02','VR-03','VR-04')
      ORDER BY r.reader_code ASC
    `);

    return { stores: singleStoreList, zonesByStore, virtualReaders };
  }

  function ensureLogicalZonesAndVirtualReaders() {
    if (adb.dialect === 'postgres' || typeof db.prepare !== 'function') {
      throw new Error('ensureLogicalZonesAndVirtualReaders() is SQLite-only; use ensureLogicalZonesAndVirtualReadersAsync().');
    }
    const stores = db.prepare('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC').all();
    if (stores.length === 0) return { stores: [], zonesByStore: {}, virtualReaders: [] };

    const primaryStore = stores[0];
    const singleStoreList = [primaryStore];

    // Ensure the canonical StyleHub store zones (Z01-Z11) exist for the single store
    const insertZone = db.prepare(`
      INSERT OR IGNORE INTO store_zones (
        store_id, code, name, zone_type, department, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?)
    `);
    const updateZone = db.prepare(`
      UPDATE store_zones
      SET name = ?, zone_type = ?, department = ?, is_illustrative_layout = 1, description = ?, is_active = 1, deleted_at = NULL
      WHERE store_id = ? AND code = ?
    `);

    for (const z of LOGICAL_ZONES_SPEC) {
      const dept = ['men', 'women', 'boys', 'girls', 'baby'].includes(z.departmentFocus) ? z.departmentFocus : '';
      insertZone.run(primaryStore.id, z.code, z.name, z.zoneType, dept, z.x, z.y, z.w, z.h, z.desc);
      updateZone.run(z.name, z.zoneType, dept, z.desc, primaryStore.id, z.code);
    }

    const zonesByStore = {};
    const zRows = db.prepare(`
      SELECT * FROM store_zones
      WHERE store_id = ? AND code IN ('Z01','Z02','Z03','Z04','Z05','Z06','Z07','Z08','Z09','Z10','Z11') AND deleted_at IS NULL
      ORDER BY code ASC
    `).all(primaryStore.id);
    zonesByStore[primaryStore.id] = Object.fromEntries(zRows.map((z) => [z.code, z]));

    // Archive old pre-redesign synthetic simulator readers on baseline stores (keep virtual readers VR-01..VR-04 & configured Phase B simulated readers ZXO-01..03, Mirror-01..03)
    db.prepare(`
      UPDATE rfid_readers
      SET is_active = 0, deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      WHERE pipeline = 'synthetic'
        AND reader_code NOT IN ('VR-01', 'VR-02', 'VR-03', 'VR-04', 'ZXO-01', 'ZXO-02', 'ZXO-03', 'Mirror-01', 'Mirror-02', 'Mirror-03')
        AND deleted_at IS NULL
    `).run();

    // Ensure Trial Rooms (TR-01..TR-03) and mapped Smart Mirrors (Mirror-01..Mirror-03) exist cleanly inside Trial Room Z04
    const pZones = zonesByStore[primaryStore.id];
    const nowIso = new Date().toISOString();
    const fitZ04Id = pZones?.Z04?.id || null;
    try {
      const insertRoom = db.prepare(`
        INSERT OR IGNORE INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
        VALUES (?, ?, ?, ?, ?, 'Available')
      `);
      for (const [rc, rn, mc] of [
        ['TR-01', 'Trial Room 01', 'Mirror-01'],
        ['TR-02', 'Trial Room 02', 'Mirror-02'],
        ['TR-03', 'Trial Room 03', 'Mirror-03'],
      ]) {
        insertRoom.run(rc, rn, mc, primaryStore.id, fitZ04Id);
        db.prepare(`
          INSERT OR IGNORE INTO rfid_readers (
            reader_code, name, model, store_id, store_zone_id, integration_mode,
            pipeline, is_live_hardware, status, last_heartbeat_at, is_active, config_json
          ) VALUES (?, ?, 'RFID Smart Mirror (SIMULATED)', ?, ?, 'simulator', 'synthetic', 0, 'simulated', ?, 1, ?)
        `).run(
          mc,
          `RFID Smart Mirror (SIMULATED) — ${rn} (${mc})`,
          primaryStore.id,
          fitZ04Id,
          nowIso,
          JSON.stringify({ assignedZoneLabel: `${rn} (${rc})`, parentTrialRoomCode: rc, parentTrialRoomName: rn, isSimulated: true })
        );
      }
    } catch {
      // Ignore if trial_rooms table is not yet migrated in legacy invocations
    }

    const insertReader = db.prepare(`
      INSERT OR IGNORE INTO rfid_readers (
        reader_code, name, model, store_id, store_zone_id, ip_address,
        integration_mode, pipeline, is_live_hardware, status, last_heartbeat_at, is_active, config_json
      ) VALUES (?, ?, 'Virtual-RFID-Sim', ?, ?, ?, 'simulator', 'synthetic', 0, 'simulated', ?, 1, ?)
    `);
    const insertAssign = db.prepare(`
      INSERT OR IGNORE INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active)
      VALUES (?, ?, ?, 1)
    `);

    for (const vr of VIRTUAL_READERS_SPEC) {
      const primaryZId = pZones[vr.primaryZoneCode]?.id ?? null;
      insertReader.run(
        vr.code,
        vr.name,
        primaryStore.id,
        primaryZId,
        vr.ip,
        nowIso,
        JSON.stringify({ virtual: true, logicalZones: vr.assignedZoneCodes })
      );
      const rdrRow = db.prepare('SELECT id FROM rfid_readers WHERE reader_code = ?').get(vr.code);
      if (rdrRow) {
        db.prepare(`
          UPDATE rfid_readers
          SET is_active = 1, deleted_at = NULL, pipeline = 'synthetic', integration_mode = 'simulator', is_live_hardware = 0,
              status = CASE WHEN status IN ('online', 'unknown') THEN 'simulated' ELSE status END,
              store_id = COALESCE(store_id, ?),
              store_zone_id = COALESCE(store_zone_id, ?)
          WHERE id = ?
        `).run(primaryStore.id, primaryZId, rdrRow.id);

        // Assign default logical zones on the single primary store
        const existingAssigns = db.prepare('SELECT COUNT(*) AS cnt FROM reader_zone_assignments WHERE reader_id = ?').get(rdrRow.id).cnt;
        if (existingAssigns === 0) {
          vr.assignedZoneCodes.forEach((zCode, idx) => {
            const z = zonesByStore[primaryStore.id]?.[zCode];
            if (z) insertAssign.run(rdrRow.id, z.id, idx + 1);
          });
        }
      }
    }

    const virtualReaders = db.prepare(`
      SELECT r.*, z.code AS primary_zone_code, z.name AS primary_zone_name
      FROM rfid_readers r
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      WHERE r.deleted_at IS NULL AND r.pipeline = 'synthetic' AND r.reader_code IN ('VR-01','VR-02','VR-03','VR-04')
      ORDER BY r.reader_code ASC
    `).all();

    return { stores: singleStoreList, zonesByStore, virtualReaders };
  }

  function ensure500GarmentCatalog(seed = 20261127) {
    if (adb.dialect === 'postgres' || typeof db.prepare !== 'function') {
      throw new Error('ensure500GarmentCatalog() is SQLite-only; PostgreSQL uses migrated catalogue data.');
    }
    const existingBaselineCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM products WHERE is_baseline = 1 AND deleted_at IS NULL
    `).get().cnt;
    const rpBaselineCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM products WHERE is_baseline = 1 AND sku LIKE 'RP-%' AND deleted_at IS NULL
    `).get().cnt;

    if (rpBaselineCount === 500 && existingBaselineCount >= 500) {
      const womenCnt = db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE is_baseline = 1 AND department = 'women' AND deleted_at IS NULL`).get().cnt;
      const menCnt = db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE is_baseline = 1 AND department = 'men' AND deleted_at IS NULL`).get().cnt;
      if (womenCnt >= 300 && menCnt >= 200) {
        return { created: false, total: existingBaselineCount, women: womenCnt, men: menCnt };
      }
    }

    const { stores, zonesByStore } = ensureLogicalZonesAndVirtualReaders();
    if (stores.length === 0) return { created: false, total: 0, women: 0, men: 0 };

    const categories = db.prepare('SELECT id, slug, department, name FROM product_categories').all();
    const catBySlug = Object.fromEntries(categories.map((c) => [c.slug, c]));
    const rand = createSeededPrng(seed);

    withTransaction(db, () => {
      // Soft-archive any prior non-baseline seeded legacy products so the active catalog reflects the approved 500 garments cleanly
      db.prepare(`
        UPDATE products
        SET is_active = 0, deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        WHERE is_baseline = 0 AND source_dataset = 'manual' AND deleted_at IS NULL
          AND sku IN (
            'DRS-EVN-101','DRS-CKT-102','DRS-MID-103','DRS-WRP-104','DRS-SLP-105','DRS-EVN-106','DRS-SHRT-107','DRS-MAX-108',
            'DRS-CKT-201','DRS-MID-202','DRS-MAX-203','DRS-SLP-204','DRS-MIN-109','DRS-EVN-110','DRS-CKT-111','DRS-WRP-112',
            'DRS-MIN-113','DRS-MID-114','DRS-MAX-205','DRS-SLP-206','DRS-SHRT-207','DRS-CKT-208','DRS-MIN-209','DRS-WRP-210',
            'MEN-SHT-301','MEN-SHT-302','MEN-TEE-303','MEN-PLO-304','MEN-TRS-305','MEN-JNS-306','MEN-JKT-307','MEN-BLZ-308',
            'MEN-SUT-309','MEN-TRD-310','MEN-ETH-311','MEN-SHR-312','WMN-SAR-401','WMN-KRT-402','WMN-TOP-403','WMN-SKT-404',
            'WMN-SLW-405','WMN-JNS-406'
          )
      `).run();

      const insertProduct = db.prepare(`
        INSERT INTO products (
          sku, name, category_id, department, subcategory, garment_type, style, brand, material,
          available_sizes, store_id, default_zone_id, unit_price, description,
          dress_type, dress_size, dress_color, size, color, barcode, stock_status, is_active, is_baseline, source_dataset
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_stock', 1, 1, 'baseline_500')
        ON CONFLICT(sku) DO UPDATE SET
          name = excluded.name,
          category_id = excluded.category_id,
          department = excluded.department,
          subcategory = excluded.subcategory,
          garment_type = excluded.garment_type,
          style = excluded.style,
          store_id = excluded.store_id,
          default_zone_id = excluded.default_zone_id,
          size = excluded.size,
          color = excluded.color,
          barcode = excluded.barcode,
          is_active = 1,
          deleted_at = NULL,
          is_baseline = 1,
          source_dataset = 'baseline_500'
      `);

      const upsertTag = db.prepare(`
        INSERT INTO rfid_tags (epc, product_id, store_id, status, notes)
        VALUES (?, ?, ?, 'assigned', ?)
        ON CONFLICT(epc) DO UPDATE SET
          product_id = excluded.product_id,
          store_id = excluded.store_id,
          status = 'assigned',
          notes = excluded.notes
      `);

      const totalWomen = 300;
      const totalMen = 200;

      const createGarment = (dept, index1Based, globalIdx) => {
        const pool = dept === 'women' ? WOMEN_GARMENTS : MEN_GARMENTS;
        const spec = pool[Math.floor(rand() * pool.length)];
        const adj = spec.adj[Math.floor(rand() * spec.adj.length)];
        const style = spec.styles[Math.floor(rand() * spec.styles.length)];
        const color = COLORS[Math.floor(rand() * COLORS.length)];
        const sizes = dept === 'women' ? WOMEN_SIZES : MEN_SIZES;
        const size = sizes[Math.floor(rand() * sizes.length)];
        const store = stores[0];
        const sZones = zonesByStore[store.id];
        const isPremium = globalIdx % 5 === 0;
        const zoneCode = isPremium ? 'Z05' : (dept === 'women' ? 'Z02' : 'Z01');
        const defaultZoneId = sZones[zoneCode]?.id ?? Object.values(sZones)[0]?.id;
        const cat = catBySlug[spec.catSlug] || categories.find((c) => c.department === dept);

        const sku = `RP-${dept === 'women' ? 'WMN' : 'MEN'}-${String(index1Based).padStart(4, '0')}`;
        const barcode = `8902026${String(globalIdx).padStart(6, '0')}`;
        const epc = `E28011702026${String(globalIdx).padStart(8, '0')}`;
        const name = `${adj} ${spec.type} (${color})`;
        const price = Math.round((dept === 'women' ? 140 : 110) + rand() * (isPremium ? 480 : 240));
        const desc = `${style} ${dept === 'women' ? "Women's" : "Men's"} ${spec.type} in ${color}, size ${size}.`;

        db.prepare('UPDATE products SET barcode = NULL WHERE barcode = ? AND sku != ?').run(barcode, sku);
        insertProduct.run(
          sku,
          name,
          cat?.id ?? null,
          dept,
          spec.type,
          spec.type,
          style,
          isPremium ? 'RetailPulse Atelier' : 'Savile & Loom',
          isPremium ? 'Mulberry Silk & Wool Blend' : 'Organic Cotton & Crepe',
          sizes.slice(0, 5).join(', '),
          store.id,
          defaultZoneId,
          price,
          desc,
          spec.type,
          size,
          color,
          size,
          color,
          barcode
        );

        const prodRow = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku);
        if (prodRow) {
          upsertTag.run(epc, prodRow.id, store.id, `Baseline RFID tag for ${sku}`);
        }
      };

      for (let i = 1; i <= totalWomen; i += 1) {
        createGarment('women', i, i);
      }
      for (let i = 1; i <= totalMen; i += 1) {
        createGarment('men', i, totalWomen + i);
      }
    });

    return { created: true, total: 500, women: 300, men: 200 };
  }

  async function getZoneReaderLookupAsync() {
    const rows = await adb.all(`
      SELECT r.id AS reader_id, r.reader_code, r.store_id, r.status,
             rza.store_zone_id, z.code AS zone_code, z.zone_type
      FROM rfid_readers r
      JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
      JOIN store_zones z ON z.id = rza.store_zone_id AND z.deleted_at IS NULL
      WHERE r.deleted_at IS NULL AND r.pipeline = 'synthetic' AND r.is_active = 1
      ORDER BY rza.priority ASC, r.reader_code ASC
    `);

    const byZoneId = new Map();
    for (const row of rows) {
      if (!byZoneId.has(row.store_zone_id)) byZoneId.set(row.store_zone_id, []);
      byZoneId.get(row.store_zone_id).push(row);
    }
    return byZoneId;
  }

  function getZoneReaderLookup() {
    const rows = db.prepare(`
      SELECT r.id AS reader_id, r.reader_code, r.store_id, r.status,
             rza.store_zone_id, z.code AS zone_code, z.zone_type
      FROM rfid_readers r
      JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
      JOIN store_zones z ON z.id = rza.store_zone_id AND z.deleted_at IS NULL
      WHERE r.deleted_at IS NULL AND r.pipeline = 'synthetic' AND r.is_active = 1
      ORDER BY rza.priority ASC, r.reader_code ASC
    `).all();

    const byZoneId = new Map();
    for (const row of rows) {
      if (!byZoneId.has(row.store_zone_id)) byZoneId.set(row.store_zone_id, []);
      byZoneId.get(row.store_zone_id).push(row);
    }
    return byZoneId;
  }

  function generateHistoricalBaseline({ seed = 20261127, days = 30, signalLossThresholdSec = 90, returnThresholdSec = 120, force = false } = {}) {
    if (adb.dialect === 'postgres' || typeof db.prepare !== 'function') {
      throw new Error('generateHistoricalBaseline() is SQLite-only; PostgreSQL preserves migrated historical baseline.');
    }
    const existingBaseline = db.prepare(`
      SELECT COUNT(*) AS cnt FROM rfid_events WHERE is_baseline = 1 AND pipeline = 'synthetic'
    `).get().cnt;

    if (existingBaseline > 0 && !force) {
      return { skipped: true, reason: 'baseline_already_exists', existingEvents: existingBaseline };
    }

    const { zonesByStore } = ensureLogicalZonesAndVirtualReaders();
    ensure500GarmentCatalog(seed);

    const garments = db.prepare(`
      SELECT p.id AS product_id, p.sku, p.department, p.store_id, p.default_zone_id, p.unit_price,
             t.id AS rfid_tag_id, t.epc
      FROM products p
      JOIN rfid_tags t ON t.product_id = p.id
      WHERE p.is_baseline = 1 AND p.deleted_at IS NULL AND t.status = 'assigned'
      ORDER BY p.id ASC
    `).all();

    if (garments.length === 0) {
      return { skipped: true, reason: 'no_baseline_garments' };
    }

    const zoneReadersMap = getZoneReaderLookup();
    const rand = createSeededPrng(seed);
    const rules = {
      ...getSessionizationRules(db),
      signalLossThresholdSec,
      returnRuleThresholdSec: returnThresholdSec,
    };

    const summary = withTransaction(db, () => {
      if (force) {
        // Clear ONLY synthetic baseline records; NEVER touch physical pipeline or active non-baseline data unless resetting
        db.prepare(`DELETE FROM signal_loss_events WHERE is_baseline = 1 AND pipeline = 'synthetic'`).run();
        db.prepare(`DELETE FROM interaction_sessions WHERE is_baseline = 1 AND pipeline = 'synthetic'`).run();
        db.prepare(`DELETE FROM pos_transactions WHERE is_baseline = 1 AND pipeline = 'synthetic'`).run();
        db.prepare(`DELETE FROM rfid_events WHERE is_baseline = 1 AND pipeline = 'synthetic'`).run();
        db.prepare(`DELETE FROM simulation_runs WHERE is_baseline = 1`).run();
      }

      const runCode = `SIM-BASE-${seed}-${Date.now().toString(36).toUpperCase()}`;
      const runInfo = db.prepare(`
        INSERT INTO simulation_runs (
          run_code, is_baseline, status, scenario, seed, speed,
          signal_loss_threshold_sec, return_threshold_sec, progress_pct, started_at, stopped_at
        ) VALUES (?, 1, 'completed', 'normal_retail', ?, 1.0, ?, ?, 100, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      `).run(runCode, seed, signalLossThresholdSec, returnThresholdSec);
      const runId = Number(runInfo.lastInsertRowid);

      const insertEv = db.prepare(`
        INSERT INTO rfid_events (
          event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code,
          store_id, store_zone_id, product_id, rssi, antenna_port,
          event_timestamp, status, event_type, is_simulated, source_type,
          pipeline, simulation_run_id, is_baseline, data_source_label, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processed', ?, 1, 'simulator', 'synthetic', ?, 1, 'SIMULATED', ?)
      `);

      const insertPos = db.prepare(`
        INSERT INTO pos_transactions (
          transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount,
          purchased_at, is_simulated, pipeline, simulation_run_id, is_baseline
        ) VALUES (?, ?, ?, ?, 1, ?, ?, 1, 'synthetic', ?, 1)
      `);

      const insertSigLoss = db.prepare(`
        INSERT INTO signal_loss_events (
          rfid_tag_id, tag_epc, product_id, store_id, store_zone_id, rfid_reader_id,
          last_successful_detection_at, inferred_signal_loss_start_at, signal_loss_confirmed_at,
          missing_duration_sec, threshold_sec, status, pipeline, simulation_run_id, is_baseline, is_simulated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'synthetic', ?, 1, 1)
      `);

      // Anchor to top of current UTC hour for clean determinism
      const anchor = new Date();
      anchor.setUTCMinutes(0, 0, 0);
      const nowMs = Date.now();
      const hourPool = [10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 18, 19, 20];

      let seq = 1;
      let eventsInserted = 0;
      let posInserted = 0;
      let sigLossInserted = 0;

      const generatedEventIds = [];

      const pushRawEvent = (g, zoneId, tsMs, eventType = 'detection', rssiJitter = 0) => {
        const candidates = zoneReadersMap.get(zoneId) || Array.from(zoneReadersMap.values())[0] || [];
        const rdr = candidates[Math.floor(rand() * candidates.length)];
        if (!rdr) return null;

        const tsIso = new Date(tsMs).toISOString();
        const evUid = `SIM-B${seed}-${seq++}`;
        const rssi = Number((-47 - rand() * 19 + rssiJitter).toFixed(1));
        const info = insertEv.run(
          evUid,
          g.rfid_tag_id,
          g.epc,
          rdr.reader_id,
          rdr.reader_code,
          g.store_id,
          zoneId,
          g.product_id,
          Math.min(-25, Math.max(-95, rssi)),
          (seq % 4) + 1,
          tsIso,
          eventType,
          runId,
          JSON.stringify({ simulated: true, baseline: true, seed, eventType })
        );
        const id = Number(info.lastInsertRowid);
        generatedEventIds.push(id);
        eventsInserted += 1;
        return { id, rdr, tsIso };
      };

      // Reserve ~12% of garments for single-session low velocity so Repeat Engagement < 100%
      const activePool = garments.slice(0, 440);
      const lowVelocityPool = garments.slice(440);

      for (let dayOffset = days - 1; dayOffset >= 0; dayOffset -= 1) {
        const dayObj = new Date(anchor.getTime() - dayOffset * 24 * 60 * 60 * 1000);
        const isWeekend = dayObj.getUTCDay() === 0 || dayObj.getUTCDay() === 6;
        const journeyCount = Math.round((isWeekend ? 48 : 34) * (dayOffset === 0 ? 0.55 : 1.0));

        for (let j = 0; j < journeyCount; j += 1) {
          const g = activePool[Math.floor(rand() * activePool.length)];
          const sZones = zonesByStore[g.store_id];
          if (!sZones) continue;

          const maxTodayHr = Math.max(0, anchor.getUTCHours() - 1);
          const hour = dayOffset === 0
            ? (maxTodayHr > 0 ? Math.floor(rand() * (maxTodayHr + 1)) : 0)
            : hourPool[Math.floor(rand() * hourPool.length)];
          const minute = Math.floor(rand() * 50);
          const second = Math.floor(rand() * 45);
          const startMs = Date.UTC(dayObj.getUTCFullYear(), dayObj.getUTCMonth(), dayObj.getUTCDate(), hour, minute, second);
          if (startMs > nowMs - 15 * 60 * 1000) continue;

          const displayZoneId = g.default_zone_id || (g.department === 'women' ? sZones.Z02.id : sZones.Z01.id);
          const fitZoneId = g.department === 'women' ? sZones.Z04.id : sZones.Z03.id;
          const billingZoneId = sZones.Z06.id;

          // Step 1: Display zone engagement (2-4 reads over 15-60s)
          const readCount = 2 + Math.floor(rand() * 3);
          const stepMs = (10 + Math.floor(rand() * 14)) * 1000;
          let cursorMs = startMs;
          let lastEv = null;
          for (let k = 0; k < readCount; k += 1) {
            lastEv = pushRawEvent(g, displayZoneId, cursorMs, 'detection');
            // Inject occasional realistic duplicate ping within duplicateWindowSec (10% of reads)
            if (k === 0 && rand() < 0.12) {
              pushRawEvent(g, displayZoneId, cursorMs + 1500, 'detection', -1);
            }
            cursorMs += stepMs;
          }

          const roll = rand();
          if (roll < 0.42) {
            // Outcome trajectory: Fitting Room -> TRIED or RETURNED or SOLD
            cursorMs += 25000;
            const fitReads = 2 + Math.floor(rand() * 3);
            for (let f = 0; f < fitReads; f += 1) {
              lastEv = pushRawEvent(g, fitZoneId, cursorMs, f === 0 ? 'movement' : 'detection');
              cursorMs += (18 + Math.floor(rand() * 20)) * 1000;
            }

            const postFit = rand();
            if (postFit < 0.34) {
              // RETURNED to display rack after fitting room
              cursorMs += Math.max(returnThresholdSec, 60) * 1000 + 15000;
              for (let r = 0; r < 2; r += 1) {
                pushRawEvent(g, displayZoneId, cursorMs, r === 0 ? 'movement' : 'detection');
                cursorMs += 15000;
              }
            } else if (postFit < 0.62) {
              // SOLD: moved to Z06 Sales / Billing + POS confirmation
              cursorMs += 30000;
              pushRawEvent(g, billingZoneId, cursorMs, 'movement');
              cursorMs += 15000;
              pushRawEvent(g, billingZoneId, cursorMs, 'detection');
              const txRef = `POS-SIM-${seed}-${posInserted + 1}`;
              insertPos.run(
                txRef,
                g.store_id,
                g.product_id,
                g.rfid_tag_id,
                g.unit_price || 195,
                new Date(cursorMs + 5000).toISOString(),
                runId
              );
              posInserted += 1;
            }
            // else stays in TRIED
          } else if (roll < 0.52) {
            // Direct display -> Sales / Billing + POS confirmation (SOLD)
            cursorMs += 25000;
            pushRawEvent(g, billingZoneId, cursorMs, 'movement');
            pushRawEvent(g, billingZoneId, cursorMs + 12000, 'detection');
            const txRef = `POS-SIM-${seed}-${posInserted + 1}`;
            insertPos.run(
              txRef,
              g.store_id,
              g.product_id,
              g.rfid_tag_id,
              g.unit_price || 195,
              new Date(cursorMs + 15000).toISOString(),
              runId
            );
            posInserted += 1;
          } else if (roll < 0.66 && lastEv) {
            // Unclassified display interaction followed by confirmed signal loss
            const lastDetMs = cursorMs - stepMs;
            insertSigLoss.run(
              g.rfid_tag_id,
              g.epc,
              g.product_id,
              g.store_id,
              displayZoneId,
              lastEv.rdr.reader_id,
              new Date(lastDetMs).toISOString(),
              new Date(lastDetMs + rules.duplicateWindowSec * 1000).toISOString(),
              new Date(lastDetMs + signalLossThresholdSec * 1000).toISOString(),
              signalLossThresholdSec + 18,
              signalLossThresholdSec,
              runId
            );
            sigLossInserted += 1;
          }
        }
      }

      // Single-session low-velocity garments
      lowVelocityPool.forEach((g, idx) => {
        const tsMs = anchor.getTime() - (2 + (idx % 20)) * 24 * 60 * 60 * 1000 + (idx % 8) * 3600000;
        if (tsMs < nowMs - 60000) {
          pushRawEvent(g, g.default_zone_id, tsMs, 'detection');
          pushRawEvent(g, g.default_zone_id, tsMs + 18000, 'detection');
        }
      });

      // Process generated baseline events in chronological order into interaction_sessions
      const evStmt = db.prepare(`SELECT * FROM rfid_events WHERE simulation_run_id = ? ORDER BY event_timestamp ASC, id ASC`);
      const evRows = evStmt.all(runId);
      let sessionsCreated = 0;
      for (const ev of evRows) {
        const res = processEventIntoSession(db, ev, rules);
        if (res.action === 'created') sessionsCreated += 1;
      }

      // Link signal_loss_events timestamps onto matching unclassified sessions
      db.prepare(`
        UPDATE interaction_sessions
        SET inferred_signal_loss_start_at = (
              SELECT sle.inferred_signal_loss_start_at FROM signal_loss_events sle
              WHERE sle.rfid_tag_id = interaction_sessions.rfid_tag_id
                AND sle.last_successful_detection_at = interaction_sessions.last_detected_at
                AND sle.simulation_run_id = interaction_sessions.simulation_run_id
              LIMIT 1
            ),
            signal_loss_confirmed_at = (
              SELECT sle.signal_loss_confirmed_at FROM signal_loss_events sle
              WHERE sle.rfid_tag_id = interaction_sessions.rfid_tag_id
                AND sle.last_successful_detection_at = interaction_sessions.last_detected_at
                AND sle.simulation_run_id = interaction_sessions.simulation_run_id
              LIMIT 1
            )
        WHERE simulation_run_id = ? AND outcome = 'UNCLASSIFIED'
      `).run(runId);

      db.prepare(`
        UPDATE simulation_runs
        SET events_generated = ?, events_processed = ?
        WHERE id = ?
      `).run(eventsInserted, eventsInserted, runId);

      db.exec(`
        UPDATE rfid_readers
        SET total_events = (SELECT COUNT(*) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id),
            last_event_at = COALESCE((SELECT MAX(event_timestamp) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id), last_event_at);
      `);

      return {
        runId,
        runCode,
        seed,
        days,
        eventsInserted,
        sessionsCreated,
        posInserted,
        sigLossInserted,
      };
    });

    return { skipped: false, ...summary };
  }

  async function getStudioState() {
    const { virtualReaders } = await ensureLogicalZonesAndVirtualReadersAsync();
    const activeRun = (await adb.get(`
      SELECT * FROM simulation_runs
      WHERE is_baseline = 0 AND COALESCE(data_source, 'simulated') != 'imported'
      ORDER BY id DESC
      LIMIT 1
    `)) || null;

    const baselineRun = (await adb.get(`
      SELECT * FROM simulation_runs
      WHERE is_baseline = 1
      ORDER BY id DESC
      LIMIT 1
    `)) || null;

    const assignments = await adb.all(`
      SELECT rza.id, rza.reader_id, r.reader_code, rza.store_zone_id, z.code AS zone_code, z.name AS zone_name, z.store_id, s.name AS store_name, rza.priority
      FROM reader_zone_assignments rza
      JOIN rfid_readers r ON r.id = rza.reader_id
      JOIN store_zones z ON z.id = rza.store_zone_id
      JOIN stores s ON s.id = z.store_id
      WHERE r.deleted_at IS NULL AND r.pipeline = 'synthetic' AND rza.is_active = 1 AND z.deleted_at IS NULL
      ORDER BY r.reader_code ASC, z.code ASC
    `);

    const recentSimEvents = await adb.all(`
      SELECT e.id, e.event_uid, e.tag_epc, e.reader_code, e.event_type, e.status, e.rssi,
             e.event_timestamp, e.data_source_label, e.is_baseline, e.simulation_run_id,
             p.name AS product_name, p.sku AS product_sku, p.department,
             z.code AS zone_code, z.name AS zone_name
      FROM rfid_events e
      LEFT JOIN products p ON p.id = e.product_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE e.pipeline = 'synthetic'
      ORDER BY e.id DESC
      LIMIT 30
    `);

    const counts = await adb.get(`
      SELECT
        SUM(CASE WHEN is_baseline = 1 AND COALESCE(data_source, 'simulated') != 'imported' THEN 1 ELSE 0 END) AS baseline_events,
        SUM(CASE WHEN is_baseline = 0 AND COALESCE(data_source, 'simulated') != 'imported' THEN 1 ELSE 0 END) AS studio_events,
        SUM(CASE WHEN data_source = 'imported' THEN 1 ELSE 0 END) AS historical_imported_events
      FROM rfid_events
      WHERE pipeline = 'synthetic'
    `);

    const simCfgRow = await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'phase_b_simulation_config'`);
    const simulationConfig = safeParseJson(simCfgRow?.setting_value, []);

    const physicalCountRow = await adb.get(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE pipeline = 'physical'`);
    const physicalCount = Number(physicalCountRow?.cnt || 0);
    const garmentStats = await adb.get(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN department = 'women' THEN 1 ELSE 0 END) AS women,
        SUM(CASE WHEN department = 'men' THEN 1 ELSE 0 END) AS men
      FROM products
      WHERE deleted_at IS NULL AND is_active = 1
    `);

    return {
      isRunning: Boolean(timer && activeRun?.status === 'running'),
      activeRun,
      baselineRun,
      simulationConfig,
      scenarios: SIMULATION_SCENARIOS,
      virtualReaders,
      readerZoneAssignments: assignments,
      recentSimEvents,
      stats: {
        baselineEvents: Number(counts?.baseline_events || 0),
        studioEvents: Number(counts?.studio_events || 0),
        historicalImportedEvents: Number(counts?.historical_imported_events || 0),
        physicalEvents: physicalCount,
        garmentsTotal: Number(garmentStats?.total || 0),
        garmentsWomen: Number(garmentStats?.women || 0),
        garmentsMen: Number(garmentStats?.men || 0),
      },
    };
  }

  async function executeSimulationStep(runId) {
    const run = await adb.get('SELECT * FROM simulation_runs WHERE id = ?', [runId]);
    if (!run || run.status !== 'running') {
      stopTimer();
      return null;
    }

    const cfg = safeParseJson(run.config_json, {});
    const totalSteps = Math.max(1, Number(cfg.totalSteps || 24));
    const currentStep = Number(cfg.currentStep || 0);

    if (currentStep >= totalSteps) {
      await adb.run(`
        UPDATE simulation_runs
        SET status = 'completed', progress_pct = 100, stopped_at = ${nowUtcExpr}
        WHERE id = ?
      `, [runId]);
      stopTimer();
      await broadcastStudioState();
      return null;
    }

    const stepSeed = Number(run.seed) + currentStep * 97;
    const rand = createSeededPrng(stepSeed);
    const { zonesByStore } = await ensureLogicalZonesAndVirtualReadersAsync();

    const garments = await adb.all(`
      SELECT p.id AS product_id, p.sku, p.department, p.store_id, p.default_zone_id, p.unit_price,
             t.id AS rfid_tag_id, t.epc
      FROM products p
      JOIN rfid_tags t ON t.product_id = p.id
      WHERE p.deleted_at IS NULL AND p.is_active = 1 AND t.status = 'assigned'
        ${cfg.storeId ? 'AND p.store_id = ?' : ''}
      ORDER BY p.id ASC
    `, cfg.storeId ? [Number(cfg.storeId)] : []);

    const emitted = [];
    const scenario = run.scenario;

    if (scenario === 'reader_offline') {
      const targetCode = cfg.targetReaderCode || 'VR-03';
      await adb.run(`UPDATE rfid_readers SET status = 'offline', updated_at = ${nowUtcExpr} WHERE reader_code = ? AND pipeline = 'synthetic'`, [targetCode]);
      if (wsService) {
        wsService.broadcast('rfid:reader_status', { readerCode: targetCode, status: 'offline', lastHeartbeatAt: new Date().toISOString() });
      }
      await adb.run(
        `UPDATE simulation_runs SET status = 'completed', progress_pct = 100, stopped_at = ${nowUtcExpr}, config_json = ? WHERE id = ?`,
        [JSON.stringify({ ...cfg, currentStep: totalSteps }), runId]
      );
      stopTimer();
      await broadcastStudioState();
      return { scenario, targetCode, status: 'offline' };
    }

    if (scenario === 'reader_recovery') {
      const targetCode = cfg.targetReaderCode || 'VR-03';
      const nowIso = new Date().toISOString();
      await adb.run(`UPDATE rfid_readers SET status = 'simulated', last_heartbeat_at = ?, updated_at = ? WHERE reader_code = ? AND pipeline = 'synthetic'`, [nowIso, nowIso, targetCode]);
      if (wsService) {
        wsService.broadcast('rfid:reader_status', { readerCode: targetCode, status: 'simulated', lastHeartbeatAt: nowIso });
      }
    }

    if (garments.length > 0) {
      const g = garments[Math.floor(rand() * garments.length)];
      const sZones = zonesByStore[g.store_id];
      const zoneReadersMap = await getZoneReaderLookupAsync();
      const displayZoneId = g.default_zone_id || (g.department === 'women' ? sZones?.Z02?.id : sZones?.Z01?.id);
      const fitZoneId = g.department === 'women' ? sZones?.Z04?.id : sZones?.Z03?.id;
      const billingZoneId = sZones?.Z06?.id;

      const pickReaderForZone = async (zId) => {
        const list = (zoneReadersMap.get(zId) || []).filter((r) => r.status !== 'offline' && r.status !== 'disconnected');
        if (list.length > 0) return list[0];
        return adb.get(`SELECT id AS reader_id, reader_code FROM rfid_readers WHERE pipeline = 'synthetic' AND status NOT IN ('offline','disconnected') AND deleted_at IS NULL LIMIT 1`);
      };

      const ingestStep = async (zId, tsOffsetMs, eventType = 'detection') => {
        const rdr = await pickReaderForZone(zId);
        if (!rdr) return;
        const tsIso = new Date(Date.now() + tsOffsetMs).toISOString();
        const res = await rfidService.ingestEvent({
          eventId: `SIM-RUN${runId}-S${currentStep}-${emitted.length}-${crypto.randomBytes(2).toString('hex')}`,
          tagEpc: g.epc,
          readerCode: rdr.reader_code,
          storeZoneId: zId,
          timestamp: tsIso,
          rssi: Number((-46 - rand() * 18).toFixed(1)),
          antennaPort: (emitted.length % 4) + 1,
          eventType,
        }, {
          sourceType: 'simulator',
          isSimulated: true,
          pipeline: 'synthetic',
          simulationRunId: runId,
          isBaseline: false,
          dataSourceLabel: 'SIMULATED',
        });
        emitted.push(res);
      };

      const recordLiveTrialAndMirror = async (item, offsetMs = 45000) => {
        try {
          const rooms = await adb.all(`SELECT id, room_code, mirror_code FROM trial_rooms WHERE store_id = ? AND is_active = 1 ORDER BY room_code ASC`, [item.store_id]);
          if (!rooms.length) return;
          const chosenRoom = rooms[(currentStep + emitted.length) % rooms.length];
          const startIso = new Date(Date.now() + 12000).toISOString();
          const endIso = new Date(Date.now() + offsetMs).toISOString();
          const durSec = Math.max(15, Math.round((offsetMs - 12000) / 1000));
          const deptNorm = ['boys', 'girls', 'baby', 'kids'].includes(String(item.department).toLowerCase())
            ? 'kids'
            : String(item.department).toLowerCase() === 'men'
              ? 'men'
              : 'women';
          const jUid = `SIM-JRN-${runId}-${currentStep}-${chosenRoom.room_code}`;
          const trUid = `TRS-LIVE-${runId}-${currentStep}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const trRow = await adb.get(`
            INSERT INTO trial_room_sessions (
              trial_session_uid, trial_room_id, trial_room_code, rfid_tag_id, tag_epc,
              product_id, sku, department, session_start, session_end, duration_sec,
              garments_entering, garments_leaving, status, journey_session_uid,
              is_simulated, data_source, data_source_label
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'Completed', ?, 1, 'simulated', 'SIMULATED')
            RETURNING id
          `, [
            trUid, chosenRoom.id, chosenRoom.room_code, item.rfid_tag_id, item.epc,
            item.product_id, item.sku, deptNorm, startIso, endIso, durSec, jUid
          ]);
          const trSessId = Number(trRow.id);
          const mirrorReader = await adb.get(`SELECT id, store_zone_id FROM rfid_readers WHERE reader_code = ? LIMIT 1`, [chosenRoom.mirror_code]);
          await adb.run(`
            INSERT INTO mirror_sessions (
              mirror_session_uid, session_start, session_end, duration_sec,
              rfid_tag_id, tag_epc, product_id, sku, department,
              mirror_reader_id, mirror_code, store_id, store_zone_id, zone_label,
              primary_interaction, mirror_outcome, trial_room_id, trial_room_session_id,
              journey_session_uid, is_simulated, data_source, data_source_label
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SIZE_SELECTED', 'Tried on garment inside trial room', ?, ?, ?, 1, 'simulated', 'SIMULATED')
          `, [
            `MS-LIVE-${runId}-${currentStep}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
            startIso, endIso, durSec, item.rfid_tag_id, item.epc, item.product_id, item.sku, deptNorm,
            mirrorReader?.id || null, chosenRoom.mirror_code, item.store_id, mirrorReader?.store_zone_id || fitZoneId,
            chosenRoom.room_code, chosenRoom.id, trSessId, jUid
          ]);
          await adb.run(`
            UPDATE trial_rooms
            SET status = CASE WHEN status = 'Offline' THEN 'Offline' ELSE 'Occupied' END,
                active_epcs_json = ?,
                updated_at = ${nowUtcExpr}
            WHERE id = ?
          `, [JSON.stringify([item.epc]), chosenRoom.id]);
        } catch {
          // Safe fallback if trial room tables unavailable
        }
      };

      if (scenario === 'duplicate_reads') {
        await ingestStep(displayZoneId, 0, 'detection');
        await ingestStep(displayZoneId, 1000, 'detection');
        await ingestStep(displayZoneId, 2000, 'detection');
      } else if (scenario === 'missed_reads') {
        const pastTs = Date.now() - (run.signal_loss_threshold_sec + 20) * 1000;
        const rdr = await pickReaderForZone(displayZoneId);
        if (rdr) {
          await rfidService.ingestEvent({
            eventId: `SIM-LOSS-${runId}-${currentStep}-${crypto.randomBytes(2).toString('hex')}`,
            tagEpc: g.epc,
            readerCode: rdr.reader_code,
            storeZoneId: displayZoneId,
            timestamp: new Date(pastTs).toISOString(),
            rssi: -58.5,
            eventType: 'detection',
          }, {
            sourceType: 'simulator',
            isSimulated: true,
            pipeline: 'synthetic',
            simulationRunId: runId,
            isBaseline: false,
            dataSourceLabel: 'SIMULATED',
          });
          await rfidService.evaluateSignalLoss({ thresholdSecOverride: run.signal_loss_threshold_sec, simulationRunId: runId });
        }
      } else if (scenario === 'fitting_room_interaction') {
        await ingestStep(displayZoneId, 0, 'detection');
        await ingestStep(fitZoneId, 15000, 'movement');
        await ingestStep(fitZoneId, 45000, 'detection');
        await recordLiveTrialAndMirror(g, 45000);
      } else if (scenario === 'sale_confirmation') {
        await ingestStep(displayZoneId, 0, 'detection');
        await ingestStep(billingZoneId, 10000, 'movement');
        const txRef = `POS-LIVE-${runId}-${currentStep}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await adb.run(`
          INSERT INTO pos_transactions (
            transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount,
            purchased_at, is_simulated, pipeline, simulation_run_id, is_baseline
          ) VALUES (?, ?, ?, ?, 1, ?, ?, 1, 'synthetic', ?, 0)
        `, [txRef, g.store_id, g.product_id, g.rfid_tag_id, g.unit_price || 195, new Date(Date.now() + 18000).toISOString(), runId]);
        await ingestStep(billingZoneId, 20000, 'detection');
      } else if (scenario === 'return_to_rack') {
        await ingestStep(fitZoneId, -((run.return_threshold_sec + 30) * 1000), 'detection');
        await ingestStep(displayZoneId, 0, 'movement');
        await ingestStep(displayZoneId, 12000, 'detection');
      } else if (scenario === 'unclassified_movement') {
        await ingestStep(displayZoneId, 0, 'detection');
      } else if (scenario === 'historical_replay') {
        const replayRows = await adb.all(`
          SELECT e.tag_epc, e.reader_code, e.store_zone_id, e.event_type, e.rssi, e.antenna_port
          FROM rfid_events e
          WHERE e.data_source = 'imported' AND e.status = 'processed'
          ORDER BY e.event_timestamp ASC, e.id ASC
          LIMIT 3 OFFSET ?
        `, [currentStep * 3]);
        const batchRows = replayRows.length > 0
          ? replayRows
          : [{ tag_epc: g.epc, reader_code: 'ZXO-01', store_zone_id: displayZoneId, event_type: 'detection', rssi: -52.4, antenna_port: 1 }];
        for (let idx = 0; idx < batchRows.length; idx += 1) {
          const ev = batchRows[idx];
          const tsIso = new Date(Date.now() + idx * 1200).toISOString();
          const res = await rfidService.ingestEvent({
            eventId: `SIM-REPLAY-${runId}-S${currentStep}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
            tagEpc: ev.tag_epc,
            readerCode: ev.reader_code || 'ZXO-01',
            storeZoneId: ev.store_zone_id || displayZoneId,
            timestamp: tsIso,
            rssi: ev.rssi ?? Number((-48 - rand() * 14).toFixed(1)),
            antennaPort: ev.antenna_port || ((idx % 4) + 1),
            eventType: ev.event_type || 'detection',
          }, {
            sourceType: 'historical_replay',
            isSimulated: true,
            pipeline: 'synthetic',
            simulationRunId: runId,
            isBaseline: false,
            dataSourceLabel: 'SIMULATED',
          });
          emitted.push(res);
        }
      } else {
        // normal_retail / high_activity / low_activity / reader_recovery
        const burst = scenario === 'high_activity' ? 3 : 1;
        for (let b = 0; b < burst; b += 1) {
          const item = b === 0 ? g : garments[Math.floor(rand() * garments.length)];
          const zId = item.default_zone_id || displayZoneId;
          await ingestStep(zId, b * 6000, 'detection');
          if (b === 0 && currentStep % 2 === 0 && scenario !== 'low_activity') {
            await recordLiveTrialAndMirror(item, 42000);
          }
        }
      }
    }

    const nextStep = currentStep + 1;
    const progress = Math.min(100, Number(((nextStep / totalSteps) * 100).toFixed(1)));
    const nextStatus = nextStep >= totalSteps ? 'completed' : 'running';

    await adb.run(`
      UPDATE simulation_runs
      SET events_generated = events_generated + ?,
          events_processed = events_processed + ?,
          progress_pct = ?,
          status = ?,
          stopped_at = CASE WHEN ? = 'completed' THEN ${nowUtcExpr} ELSE stopped_at END,
          config_json = ?
      WHERE id = ?
    `, [
      emitted.length,
      emitted.filter((e) => e?.ok).length,
      progress,
      nextStatus,
      nextStatus,
      JSON.stringify({ ...cfg, currentStep: nextStep }),
      runId
    ]);

    if (nextStatus === 'completed') stopTimer();
    await broadcastStudioState();
    return { step: nextStep, progress, emittedCount: emitted.length };
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    activeRunId = null;
  }

  async function broadcastStudioState() {
    if (wsService) {
      wsService.broadcast('simulation:state', await getStudioState());
    }
  }

  async function startSimulation({
    scenario = 'normal_retail',
    seed = 20261127,
    speed = 1,
    signalLossThresholdSec = 90,
    returnThresholdSec = 120,
    storeId = null,
    targetReaderCode = 'VR-03',
    totalSteps = 20,
    immediateSteps = 1,
  } = {}) {
    stopTimer();
    await ensureLogicalZonesAndVirtualReadersAsync();

    const safeSpeed = Math.min(10, Math.max(0.5, Number(speed || 1)));
    const safeSteps = Math.min(100, Math.max(1, Number(totalSteps || 20)));
    const runCode = `SIM-RUN-${Date.now().toString(36).toUpperCase()}`;

    const infoRow = await adb.get(`
      INSERT INTO simulation_runs (
        run_code, is_baseline, status, scenario, seed, speed,
        signal_loss_threshold_sec, return_threshold_sec, progress_pct, config_json, started_at
      ) VALUES (?, 0, 'running', ?, ?, ?, ?, ?, 0, ?, ${nowUtcExpr})
      RETURNING id
    `, [
      runCode,
      scenario,
      Number(seed || 20261127),
      safeSpeed,
      Number(signalLossThresholdSec || 90),
      Number(returnThresholdSec || 120),
      JSON.stringify({ currentStep: 0, totalSteps: safeSteps, storeId, targetReaderCode })
    ]);

    const runId = Number(infoRow.id);
    activeRunId = runId;

    for (let i = 0; i < immediateSteps; i += 1) {
      await executeSimulationStep(runId);
    }

    const updated = await adb.get('SELECT status FROM simulation_runs WHERE id = ?', [runId]);
    if (updated?.status === 'running') {
      const intervalMs = Math.max(250, Math.round(1500 / safeSpeed));
      timer = setInterval(async () => {
        try {
          await executeSimulationStep(runId);
        } catch (err) {
          logger?.error('Simulation tick failed', { message: err.message });
          stopTimer();
        }
      }, intervalMs);
    }

    return getStudioState();
  }

  async function pauseSimulation() {
    if (activeRunId) {
      await adb.run(`UPDATE simulation_runs SET status = 'paused', paused_at = ${nowUtcExpr} WHERE id = ?`, [activeRunId]);
    } else {
      await adb.run(`UPDATE simulation_runs SET status = 'paused', paused_at = ${nowUtcExpr} WHERE is_baseline = 0 AND status = 'running'`);
    }
    stopTimer();
    await broadcastStudioState();
    return getStudioState();
  }

  async function resumeSimulation() {
    const run = await adb.get(`SELECT * FROM simulation_runs WHERE is_baseline = 0 AND status = 'paused' ORDER BY id DESC LIMIT 1`);
    if (!run) return getStudioState();

    await adb.run(`UPDATE simulation_runs SET status = 'running' WHERE id = ?`, [run.id]);
    activeRunId = run.id;
    const intervalMs = Math.max(250, Math.round(1500 / Math.max(0.5, run.speed || 1)));
    timer = setInterval(async () => {
      try {
        await executeSimulationStep(run.id);
      } catch (err) {
        logger?.error('Simulation resume tick failed', { message: err.message });
        stopTimer();
      }
    }, intervalMs);
    await executeSimulationStep(run.id);
    await broadcastStudioState();
    return getStudioState();
  }

  async function stopSimulation() {
    if (activeRunId) {
      await adb.run(`UPDATE simulation_runs SET status = 'stopped', stopped_at = ${nowUtcExpr} WHERE id = ?`, [activeRunId]);
    } else {
      await adb.run(`UPDATE simulation_runs SET status = 'stopped', stopped_at = ${nowUtcExpr} WHERE is_baseline = 0 AND status IN ('running', 'paused')`);
    }
    stopTimer();
    await broadcastStudioState();
    return getStudioState();
  }

  /**
   * CRITICAL RESET RULE:
   * Clears ONLY newly generated Simulation Studio data (is_baseline = 0 AND pipeline = 'synthetic').
   * NEVER deletes the 30-day historical baseline (is_baseline = 1).
   * NEVER deletes physical hardware data (pipeline = 'physical').
   */
  async function resetSimulationActivity() {
    stopTimer();
    const deleted = await adb.transaction(async (tx) => {
      const sigLoss = (await tx.run(`DELETE FROM signal_loss_events WHERE is_baseline = 0 AND pipeline = 'synthetic'`)).changes;
      const sessions = (await tx.run(`DELETE FROM interaction_sessions WHERE is_baseline = 0 AND pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`)).changes;
      const pos = (await tx.run(`DELETE FROM pos_transactions WHERE is_baseline = 0 AND pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`)).changes;
      const events = (await tx.run(`DELETE FROM rfid_events WHERE is_baseline = 0 AND pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`)).changes;
      const runs = (await tx.run(`DELETE FROM simulation_runs WHERE is_baseline = 0 AND COALESCE(data_source, 'simulated') != 'imported'`)).changes;
      try {
        await tx.run(`DELETE FROM mirror_sessions WHERE COALESCE(data_source, 'simulated') = 'simulated'`);
        await tx.run(`DELETE FROM trial_room_sessions WHERE COALESCE(data_source, 'simulated') = 'simulated'`);
        await tx.run(`UPDATE trial_rooms SET status = CASE WHEN status = 'Offline' THEN 'Offline' ELSE 'Available' END, active_epcs_json = '[]'`);
      } catch {
        // Ignore if optional tables unavailable
      }

      // Restore virtual readers back to clean 'simulated' state
      await tx.run(`
        UPDATE rfid_readers
        SET status = 'simulated',
            total_events = (SELECT COUNT(*) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id),
            updated_at = ${nowUtcExpr}
        WHERE pipeline = 'synthetic' AND deleted_at IS NULL
      `);

      return { sigLoss, sessions, pos, events, runs };
    });

    await broadcastStudioState();
    return { ok: true, deleted, state: await getStudioState() };
  }

  async function regenerateBaseline({ seed = 20261127, signalLossThresholdSec = 90, returnThresholdSec = 120 } = {}) {
    if (adb.dialect === 'postgres') {
      return {
        ok: false,
        message: 'Baseline regeneration is only supported in SQLite mode; migrated PostgreSQL historical baseline is protected.',
        state: await getStudioState(),
      };
    }
    stopTimer();
    // Reset non-baseline simulation studio runs too before rebuilding baseline cleanly (preserve imported historical workbook)
    withTransaction(db, () => {
      db.prepare(`DELETE FROM signal_loss_events WHERE pipeline = 'synthetic'`).run();
      db.prepare(`DELETE FROM interaction_sessions WHERE pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`).run();
      db.prepare(`DELETE FROM pos_transactions WHERE pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`).run();
      db.prepare(`DELETE FROM rfid_events WHERE pipeline = 'synthetic' AND COALESCE(data_source, 'simulated') != 'imported'`).run();
      db.prepare(`DELETE FROM simulation_runs WHERE COALESCE(data_source, 'simulated') != 'imported'`).run();
    });

    const result = generateHistoricalBaseline({
      seed: Number(seed || 20261127),
      days: 30,
      signalLossThresholdSec: Number(signalLossThresholdSec || 90),
      returnThresholdSec: Number(returnThresholdSec || 120),
      force: true,
    });

    await broadcastStudioState();
    return { ok: true, baseline: result, state: await getStudioState() };
  }

  async function updateVirtualReaderAssignments(readerId, zoneIds = []) {
    const reader = await adb.get(`SELECT id, store_id, pipeline FROM rfid_readers WHERE id = ? AND deleted_at IS NULL`, [readerId]);
    if (!reader || reader.pipeline !== 'synthetic') {
      return { ok: false, message: 'Virtual reader not found.' };
    }
    const cleanIds = Array.from(new Set(zoneIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
    if (cleanIds.length === 0) {
      return { ok: false, message: 'At least one logical zone assignment is required.' };
    }

    await adb.transaction(async (tx) => {
      await tx.run('DELETE FROM reader_zone_assignments WHERE reader_id = ?', [readerId]);
      for (let idx = 0; idx < cleanIds.length; idx += 1) {
        await tx.run('INSERT INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active) VALUES (?, ?, ?, 1)', [readerId, cleanIds[idx], idx + 1]);
      }
      await tx.run(`UPDATE rfid_readers SET store_zone_id = ?, updated_at = ${nowUtcExpr} WHERE id = ?`, [cleanIds[0], readerId]);
    });

    return { ok: true, state: await getStudioState() };
  }

  function shutdown() {
    stopTimer();
  }

  return {
    ensureLogicalZonesAndVirtualReaders,
    ensure500GarmentCatalog,
    generateHistoricalBaseline,
    getStudioState,
    startSimulation,
    pauseSimulation,
    resumeSimulation,
    stopSimulation,
    resetSimulationActivity,
    regenerateBaseline,
    updateVirtualReaderAssignments,
    shutdown,
  };
}

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
