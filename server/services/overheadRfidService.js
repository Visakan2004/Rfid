import { withTransaction } from '../db/connection.js';
import { calcGrowthPct, resolveDateRange } from './analyticsService.js';

export const OVERHEAD_ZONE_SPECS = [
  { code: 'OH-ENT', name: 'Entrance Area', zoneType: 'entrance', departmentFocus: 'all', x: 0, y: 0, w: 2, h: 1, sort: 10 },
  { code: 'OH-MEN', name: "Men's Display", zoneType: 'display', departmentFocus: 'men', x: 2, y: 0, w: 2, h: 1, sort: 20 },
  { code: 'OH-WMN', name: "Women's Display", zoneType: 'display', departmentFocus: 'women', x: 4, y: 0, w: 2, h: 1, sort: 30 },
  { code: 'OH-PRM', name: 'Premium Display', zoneType: 'promotional', departmentFocus: 'all', x: 0, y: 1, w: 2, h: 1, sort: 40 },
  { code: 'OH-FIT1', name: 'Fitting Room 1', zoneType: 'fitting_room', departmentFocus: 'women', x: 2, y: 1, w: 1, h: 1, sort: 50 },
  { code: 'OH-FIT2', name: 'Fitting Room 2', zoneType: 'fitting_room', departmentFocus: 'men', x: 3, y: 1, w: 1, h: 1, sort: 60 },
  { code: 'OH-COL', name: 'Product Collection Area', zoneType: 'aisle', departmentFocus: 'all', x: 4, y: 1, w: 1, h: 1, sort: 70 },
  { code: 'OH-CHK', name: 'Checkout Area', zoneType: 'checkout', departmentFocus: 'all', x: 5, y: 1, w: 1, h: 1, sort: 80 },
];

const OVERHEAD_DEFINITIONS = [
  {
    term: 'RFID Detection',
    definition: 'A single qualifying tag-read record logged by an overhead reader beam within a defined retail zone.',
  },
  {
    term: 'Unique Product',
    definition: 'A distinct fashion SKU associated with one or more qualifying overhead RFID tag reads in the selected period.',
  },
  {
    term: 'Zone Activity',
    definition: 'Total qualifying overhead RFID detections attributed to a specific instrumented zone.',
  },
  {
    term: 'Product Dwell Time',
    definition: 'Observed elapsed time (seconds) a tagged item stays within a zone before exit or inactivity timeout. Does not use unverified X/Y coordinates.',
  },
  {
    term: 'Product Movement',
    definition: 'A qualifying zone-to-zone transition (entry, exit, transfer, or return to display) inferred from sequential reads of the same EPC tag.',
  },
];

const MEN_ADJECTIVES = ['Tailored', 'Oxford', 'Mercerized', 'Selvedge', 'Structured', 'Lightweight', 'Heritage', 'Cashmere', 'Linen', 'Executive'];
const WOMEN_ADJECTIVES = ['Silk', 'Pleated', 'Drape', 'Chiffon', 'Tailored', 'Satin', 'Atelier', 'Velvet', 'Linen', 'Embroidered'];

function createSeededRng(initialSeed = 772026) {
  let state = initialSeed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function createOverheadRfidService(db) {
  function isSimulationEnabled() {
    const row = db.prepare(`SELECT setting_value FROM system_settings WHERE setting_key = 'overhead_simulation_enabled'`).get();
    return row ? row.setting_value === 'true' : true;
  }

  function ensureZonesAndReaders(storeId, storeCode, storeIdx) {
    const insertZone = db.prepare(`
      INSERT OR IGNORE INTO overhead_zones (
        store_id, code, name, zone_type, department_focus, layout_x, layout_y, layout_w, layout_h, sort_order, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const z of OVERHEAD_ZONE_SPECS) {
      insertZone.run(storeId, z.code, z.name, z.zoneType, z.departmentFocus, z.x, z.y, z.w, z.h, z.sort);
    }

    const zoneRows = db.prepare('SELECT * FROM overhead_zones WHERE store_id = ? ORDER BY sort_order ASC').all(storeId);
    const zoneByCode = Object.fromEntries(zoneRows.map((z) => [z.code, z]));

    const prefix = storeIdx === 0 ? 'ZX-OH-NYC' : 'ZX-OH-BH';
    const nowIso = new Date().toISOString();
    const warnIso = new Date(Date.now() - 180 * 1000).toISOString();

    const readerDefs = [
      [`${prefix}-01`, `${storeCode} Overhead Main & Men's Array`, zoneByCode['OH-MEN']?.id, 'OH-ENT,OH-MEN', 'online', nowIso],
      [`${prefix}-02`, `${storeCode} Overhead Women's & Premium Array`, zoneByCode['OH-WMN']?.id, 'OH-WMN,OH-PRM', 'online', nowIso],
      [`${prefix}-03`, `${storeCode} Overhead Fitting Suite Portal`, zoneByCode['OH-FIT1']?.id, 'OH-FIT1,OH-FIT2', storeIdx === 0 ? 'online' : 'warning', storeIdx === 0 ? nowIso : warnIso],
      [`${prefix}-04`, `${storeCode} Overhead Collection & Checkout Beam`, zoneByCode['OH-CHK']?.id, 'OH-COL,OH-CHK', 'online', nowIso],
    ];

    const insertReader = db.prepare(`
      INSERT OR IGNORE INTO overhead_readers (
        reader_code, name, model, store_id, primary_zone_id, coverage_zone_codes,
        antenna_beams, mount_height_m, status, is_simulated, last_heartbeat_at, is_active
      ) VALUES (?, ?, 'i-TEK SkaniXa ZX-OH', ?, ?, ?, 4, 3.6, ?, 1, ?, 1)
    `);
    for (const r of readerDefs) {
      insertReader.run(r[0], r[1], storeId, r[2], r[3], r[4], r[5]);
    }

    const readerRows = db.prepare('SELECT * FROM overhead_readers WHERE store_id = ?').all(storeId);
    const zoneToReader = {};
    for (const z of zoneRows) {
      const rdr =
        readerRows.find((r) => r.primary_zone_id === z.id) ||
        readerRows.find((r) => r.coverage_zone_codes.split(',').includes(z.code)) ||
        readerRows[0];
      zoneToReader[z.id] = rdr;
    }

    return { zoneRows, zoneByCode, readerRows, zoneToReader };
  }

  function generateMockCatalogAndHistory({ days = 42 } = {}) {
    const stores = db.prepare('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC').all();
    if (stores.length === 0) return { productsCount: 0, detectionsCount: 0 };

    const categories = db.prepare('SELECT id, department, name, slug FROM product_categories WHERE is_active = 1 ORDER BY department, sort_order').all();
    const menCats = categories.filter((c) => c.department === 'men');
    const womenCats = categories.filter((c) => c.department === 'women');
    if (menCats.length === 0 || womenCats.length === 0) return { productsCount: 0, detectionsCount: 0 };

    const rand = createSeededRng(772026);
    let productsCount = 0;
    let detectionsCount = 0;

    withTransaction(db, () => {
      const storeMetaList = stores.map((st, idx) => ({
        store: st,
        ...ensureZonesAndReaders(st.id, st.code, idx),
      }));

      // Seed 360 deterministic tagged fashion products (180 Men's + 180 Women's) if missing
      const existingProducts = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_products WHERE is_simulated = 1').get().cnt;
      if (existingProducts < 360) {
        const insertProd = db.prepare(`
          INSERT OR IGNORE INTO overhead_products (
            sku, epc, name, department, category_id, category_name, store_id, home_zone_id, is_premium, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `);
        for (let i = 1; i <= 360; i += 1) {
          const dept = i <= 180 ? 'men' : 'women';
          const catPool = dept === 'men' ? menCats : womenCats;
          const cat = catPool[(i - 1) % catPool.length];
          const sMeta = storeMetaList[(i - 1) % storeMetaList.length];
          const isPremium = i % 5 === 0 ? 1 : 0;
          const homeCode = isPremium ? 'OH-PRM' : (dept === 'men' ? 'OH-MEN' : 'OH-WMN');
          const homeZoneId = sMeta.zoneByCode[homeCode]?.id || sMeta.zoneRows[0]?.id;
          const adjPool = dept === 'men' ? MEN_ADJECTIVES : WOMEN_ADJECTIVES;
          const adj = adjPool[(i * 3) % adjPool.length];
          const singular = cat.name.replace(/s$/, '');
          const sku = `OH-${dept === 'men' ? 'MEN' : 'WMN'}-${String(i).padStart(3, '0')}`;
          const epc = `E280119120004${String(i).padStart(5, '0')}`;
          const name = `${dept === 'men' ? "Men's" : "Women's"} ${adj} ${singular} #${String(i).padStart(3, '0')}`;
          insertProd.run(sku, epc, name, dept, cat.id, cat.name, sMeta.store.id, homeZoneId, isPremium);
        }
      }

      const prodRows = db.prepare('SELECT * FROM overhead_products WHERE is_simulated = 1 ORDER BY id ASC').all();
      productsCount = prodRows.length;

      // Skip heavy telemetry generation if simulated detections already populated
      const existingDetCount = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_detections WHERE is_simulated = 1').get().cnt;
      if (existingDetCount === 0 && prodRows.length > 0) {
        const insertDet = db.prepare(`
          INSERT OR IGNORE INTO overhead_detections (
            detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
            reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `);

        // Anchor timestamps deterministically to start of current UTC hour so repeated seeds are stable
        const anchorDate = new Date();
        anchorDate.setUTCMinutes(0, 0, 0);
        const anchorMs = anchorDate.getTime();
        const storeMetaMap = Object.fromEntries(storeMetaList.map((m) => [m.store.id, m]));

        // Hour weights reflecting morning ramp, afternoon steady, and evening fitting-room peaks
        const hourPool = [9, 10, 10, 11, 11, 12, 13, 14, 14, 15, 15, 16, 16, 17, 17, 18, 18, 18, 19, 19, 20, 21];
        let seq = 1;

        for (let dayOffset = days - 1; dayOffset >= 0; dayOffset -= 1) {
          const dayTs = anchorMs - dayOffset * 24 * 60 * 60 * 1000;
          const dayObj = new Date(dayTs);
          const isWeekend = dayObj.getUTCDay() === 0 || dayObj.getUTCDay() === 6;
          const isPriorWindow = dayOffset >= 30;
          const volume = Math.round((isWeekend ? 62 : 42) * (isPriorWindow ? 0.88 : 1.0) * (dayOffset === 0 ? 0.55 : 1.0));

          for (let j = 0; j < volume; j += 1) {
            const item = prodRows[Math.floor(rand() * prodRows.length)];
            const sMeta = storeMetaMap[item.store_id];
            if (!sMeta) continue;

            const hour = dayOffset === 0
              ? Math.max(0, Math.min(anchorDate.getUTCHours(), hourPool[Math.floor(rand() * hourPool.length)]))
              : hourPool[Math.floor(rand() * hourPool.length)];
            const minute = Math.floor(rand() * 55);
            const second = Math.floor(rand() * 50);
            const tsBase = Date.UTC(dayObj.getUTCFullYear(), dayObj.getUTCMonth(), dayObj.getUTCDate(), hour, minute, second);
            if (tsBase > Date.now() - 120000) continue;

            const homeZId = item.home_zone_id || sMeta.zoneByCode['OH-ENT']?.id;
            const homeRdr = sMeta.zoneToReader[homeZId];
            if (!homeRdr) continue;

            // 1. Initial display / entrance presence read
            const startDwell = 35 + Math.floor(rand() * 145);
            insertDet.run(
              `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, homeZId, null,
              homeRdr.id, homeRdr.reader_code, 'presence', startDwell, 2 + Math.floor(rand() * 5),
              Number((-49 - rand() * 15).toFixed(1)), new Date(tsBase).toISOString()
            );
            detectionsCount += 1;

            // 2. Movement flow (48% move to fitting room or collection/entrance, higher in afternoon/evening)
            const flowRoll = rand();
            const isFittingPeak = hour >= 13 && hour <= 20;
            if (flowRoll < (isFittingPeak ? 0.42 : 0.28)) {
              const fitCode = item.department === 'men'
                ? (rand() < 0.7 ? 'OH-FIT2' : 'OH-FIT1')
                : (rand() < 0.72 ? 'OH-FIT1' : 'OH-FIT2');
              const fitZ = sMeta.zoneByCode[fitCode];
              const fitRdr = fitZ ? sMeta.zoneToReader[fitZ.id] : null;
              if (fitZ && fitRdr) {
                const enterTs = tsBase + (startDwell + 25) * 1000;
                const fitDwell = 135 + Math.floor(rand() * 290);
                insertDet.run(
                  `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, fitZ.id, homeZId,
                  fitRdr.id, fitRdr.reader_code, 'entry', fitDwell, 4 + Math.floor(rand() * 8),
                  Number((-46 - rand() * 12).toFixed(1)), new Date(enterTs).toISOString()
                );
                detectionsCount += 1;

                // Fitting room exit -> either Return to Display, Collection Area, or Checkout Area
                const exitTs = enterTs + (fitDwell + 20) * 1000;
                if (exitTs < Date.now() - 30000) {
                  const outcomeRoll = rand();
                  if (outcomeRoll < 0.44) {
                    const retRdr = sMeta.zoneToReader[homeZId];
                    if (retRdr) {
                      insertDet.run(
                        `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, homeZId, fitZ.id,
                        retRdr.id, retRdr.reader_code, 'return_to_display', 55 + Math.floor(rand() * 95), 3,
                        Number((-51 - rand() * 14).toFixed(1)), new Date(exitTs).toISOString()
                      );
                      detectionsCount += 1;
                    }
                  } else if (outcomeRoll < 0.74) {
                    const colZ = sMeta.zoneByCode['OH-COL'];
                    const colRdr = colZ ? sMeta.zoneToReader[colZ.id] : null;
                    if (colZ && colRdr) {
                      insertDet.run(
                        `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, colZ.id, fitZ.id,
                        colRdr.id, colRdr.reader_code, 'exit', 45 + Math.floor(rand() * 80), 3,
                        Number((-52 - rand() * 12).toFixed(1)), new Date(exitTs).toISOString()
                      );
                      detectionsCount += 1;
                    }
                  } else {
                    const chkZ = sMeta.zoneByCode['OH-CHK'];
                    const chkRdr = chkZ ? sMeta.zoneToReader[chkZ.id] : null;
                    if (chkZ && chkRdr) {
                      insertDet.run(
                        `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, chkZ.id, fitZ.id,
                        chkRdr.id, chkRdr.reader_code, 'exit', 38 + Math.floor(rand() * 65), 2,
                        Number((-50 - rand() * 12).toFixed(1)), new Date(exitTs).toISOString()
                      );
                      detectionsCount += 1;
                    }
                  }
                }
              }
            } else if (flowRoll < 0.62) {
              // Entrance/Display -> Collection or Premium cross-zone transfer
              const targetCode = homeZId === sMeta.zoneByCode['OH-PRM']?.id ? 'OH-CHK' : (rand() < 0.5 ? 'OH-ENT' : 'OH-COL');
              const targetZ = sMeta.zoneByCode[targetCode];
              const targetRdr = targetZ ? sMeta.zoneToReader[targetZ.id] : null;
              if (targetZ && targetRdr && targetZ.id !== homeZId) {
                const moveTs = tsBase + (startDwell + 40) * 1000;
                if (moveTs < Date.now() - 30000) {
                  insertDet.run(
                    `OH-SIM-${seq++}`, item.id, item.epc, item.store_id, targetZ.id, homeZId,
                    targetRdr.id, targetRdr.reader_code, 'transfer', 40 + Math.floor(rand() * 110), 2 + Math.floor(rand() * 4),
                    Number((-53 - rand() * 13).toFixed(1)), new Date(moveTs).toISOString()
                  );
                  detectionsCount += 1;
                }
              }
            }
          }
        }
      }
    });

    return { productsCount, detectionsCount };
  }

  function ensureOverheadSeeded() {
    if (!isSimulationEnabled()) return { enabled: false };
    const zoneCnt = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_zones').get().cnt;
    const prodCnt = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_products').get().cnt;
    const detCnt = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_detections WHERE is_simulated = 1').get().cnt;
    if (zoneCnt === 0 || prodCnt < 300 || detCnt === 0) {
      return { enabled: true, seeded: generateMockCatalogAndHistory({ days: 42 }) };
    }
    return { enabled: true, alreadySeeded: true };
  }

  function toggleSimulation({ enabled, action = 'toggle', count = 12, department = '', scenario = 'mixed' } = {}) {
    const nextVal = enabled !== undefined ? (enabled ? 'true' : 'false') : (isSimulationEnabled() ? 'true' : 'false');
    db.prepare(`
      INSERT INTO system_settings (setting_key, setting_value, value_type, category, description)
      VALUES ('overhead_simulation_enabled', ?, 'boolean', 'rfid', 'Enable overhead RFID mock telemetry')
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `).run(nextVal);

    if (nextVal === 'false') {
      const removed = db.prepare('DELETE FROM overhead_detections WHERE is_simulated = 1').run().changes;
      return { enabled: false, removedSimulatedDetections: removed };
    }

    if (action === 'reseed') {
      db.prepare('DELETE FROM overhead_detections WHERE is_simulated = 1').run();
      const seeded = generateMockCatalogAndHistory({ days: 42 });
      return { enabled: true, reseeded: seeded };
    }

    if (action === 'emit') {
      ensureOverheadSeeded();
      const safeDept = department === 'men' || department === 'women' ? department : '';
      const limitCount = Math.min(50, Math.max(1, Number(count) || 12));
      const items = safeDept
        ? db.prepare('SELECT * FROM overhead_products WHERE is_simulated = 1 AND department = ? ORDER BY RANDOM() LIMIT ?').all(safeDept, limitCount)
        : db.prepare('SELECT * FROM overhead_products WHERE is_simulated = 1 ORDER BY RANDOM() LIMIT ?').all(limitCount);
      const nowMs = Date.now();
      let inserted = 0;
      const sampleEvents = [];
      withTransaction(db, () => {
        const insertDet = db.prepare(`
          INSERT INTO overhead_detections (
            detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
            reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `);
        items.forEach((item, idx) => {
          const allZones = db.prepare('SELECT * FROM overhead_zones WHERE store_id = ?').all(item.store_id);
          let candidateZones = allZones;
          if (scenario === 'fitting_room') {
            const fitZ = allZones.filter((z) => z.zone_type === 'fitting_room');
            if (fitZ.length > 0) candidateZones = fitZ;
          } else if (scenario === 'transfer') {
            const nonHome = allZones.filter((z) => z.id !== item.home_zone_id);
            if (nonHome.length > 0) candidateZones = nonHome;
          } else if (scenario === 'presence') {
            const homeOrDisplay = allZones.filter((z) => z.id === item.home_zone_id || z.zone_type === 'display');
            if (homeOrDisplay.length > 0) candidateZones = homeOrDisplay;
          }
          const targetZ = candidateZones[idx % candidateZones.length] || allZones[0];
          const fromZ = allZones.find((z) => z.id === item.home_zone_id) || null;
          const rdr = db.prepare('SELECT * FROM overhead_readers WHERE store_id = ? AND (primary_zone_id = ? OR coverage_zone_codes LIKE ?) LIMIT 1').get(item.store_id, targetZ?.id, `%${targetZ?.code}%`);
          if (!targetZ || !rdr) return;
          const mv = scenario === 'presence'
            ? 'presence'
            : targetZ.zone_type === 'fitting_room'
              ? 'entry'
              : targetZ.zone_type === 'display'
                ? 'return_to_display'
                : 'transfer';
          const dwellSec = 45 + ((idx * 19) % 210);
          const tsIso = new Date(nowMs - idx * 2000).toISOString();
          const uid = `OH-LIVE-SIM-${nowMs}-${idx}`;
          insertDet.run(
            uid, item.id, item.epc, item.store_id, targetZ.id, item.home_zone_id,
            rdr.id, rdr.reader_code, mv, dwellSec, 3, -49.5, tsIso
          );
          inserted += 1;
          sampleEvents.push({
            detectionUid: uid,
            sku: item.sku,
            name: item.name,
            department: item.department,
            categoryName: item.category_name,
            epc: item.epc,
            zoneName: targetZ.name,
            fromZoneName: fromZ?.name || null,
            readerCode: rdr.reader_code,
            movementType: mv,
            dwellSec,
            eventTimestamp: tsIso,
            isSimulated: true,
          });
        });
      });
      return { enabled: true, emitted: inserted, department: safeDept || 'all', scenario, sampleEvents };
    }

    const res = ensureOverheadSeeded();
    return { enabled: true, ...res };
  }

  function ingestLiveEvent({ epc, readerCode, zoneCode, dwellSec = 45, movementType = 'presence', rssi = -52, timestamp } = {}) {
    const prod = db.prepare('SELECT * FROM overhead_products WHERE epc = ?').get(String(epc || '').toUpperCase());
    const reader = db.prepare('SELECT * FROM overhead_readers WHERE reader_code = ?').get(readerCode);
    const zone = db.prepare('SELECT * FROM overhead_zones WHERE store_id = ? AND code = ?').get(reader?.store_id || prod?.store_id, zoneCode);
    if (!prod || !reader || !zone) {
      return { accepted: false, reason: 'Unknown overhead product EPC, readerCode, or zoneCode' };
    }
    const uid = `OH-HW-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    db.prepare(`
      INSERT INTO overhead_detections (
        detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
        reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
    `).run(uid, prod.id, prod.epc, zone.store_id, zone.id, prod.home_zone_id, reader.id, reader.reader_code, movementType, Number(dwellSec) || 0, rssi, timestamp || new Date().toISOString());
    return { accepted: true, detectionUid: uid };
  }

  function buildWhere(filters, startIso, endIso, alias = 'd') {
    const clauses = [`${alias}.event_timestamp >= ?`, `${alias}.event_timestamp <= ?`];
    const params = [startIso, endIso];

    if (filters.storeId) {
      clauses.push(`${alias}.store_id = ?`);
      params.push(filters.storeId);
    }
    if (filters.zoneId) {
      clauses.push(`${alias}.zone_id = ?`);
      params.push(filters.zoneId);
    }
    if (filters.readerId) {
      clauses.push(`${alias}.reader_id = ?`);
      params.push(filters.readerId);
    }
    if (filters.movementType) {
      clauses.push(`${alias}.movement_type = ?`);
      params.push(filters.movementType);
    }
    if (filters.department === 'men' || filters.department === 'women') {
      clauses.push('p.department = ?');
      params.push(filters.department);
    }
    if (filters.categoryId) {
      clauses.push('p.category_id = ?');
      params.push(filters.categoryId);
    }
    if (filters.dataSource === 'live') {
      clauses.push(`${alias}.is_simulated = 0`);
    } else if (filters.dataSource === 'simulated') {
      clauses.push(`${alias}.is_simulated = 1`);
    }

    return { where: clauses.join(' AND '), params };
  }

  function getOverheadAnalytics(rawFilters = {}, authUser = null) {
    ensureOverheadSeeded();

    const isScopedRole =
      authUser &&
      !authUser.roleSlugs.includes('super_admin') &&
      !authUser.roleSlugs.includes('analyst') &&
      authUser.assigned_store_id;

    const filters = {
      storeId: isScopedRole ? authUser.assigned_store_id : (rawFilters.storeId ? Number(rawFilters.storeId) : null),
      department: rawFilters.department === 'men' || rawFilters.department === 'women' ? rawFilters.department : '',
      zoneId: rawFilters.zoneId ? Number(rawFilters.zoneId) : null,
      categoryId: rawFilters.categoryId ? Number(rawFilters.categoryId) : null,
      readerId: rawFilters.readerId ? Number(rawFilters.readerId) : null,
      movementType: rawFilters.movementType ? String(rawFilters.movementType).trim() : '',
      dataSource: rawFilters.dataSource || 'all',
    };

    const range = resolveDateRange(rawFilters);
    const curW = buildWhere(filters, range.startIso, range.endIso, 'd');
    const prevW = buildWhere(filters, range.prevStartIso, range.prevEndIso, 'd');

    const curAgg = db.prepare(`
      SELECT COUNT(*) AS total_detections,
             COUNT(DISTINCT d.epc) AS unique_tags,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             COUNT(DISTINCT d.zone_id) AS active_zones,
             ROUND(COALESCE(AVG(d.dwell_sec), 0), 1) AS avg_dwell_sec,
             SUM(CASE WHEN d.is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_count,
             SUM(CASE WHEN d.is_simulated = 0 THEN 1 ELSE 0 END) AS live_count
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
    `).get(...curW.params);

    const prevAgg = db.prepare(`
      SELECT COUNT(*) AS total_detections,
             COUNT(DISTINCT d.epc) AS unique_tags,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             COUNT(DISTINCT d.zone_id) AS active_zones,
             ROUND(COALESCE(AVG(d.dwell_sec), 0), 1) AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${prevW.where}
    `).get(...prevW.params);

    const configuredZonesTotal = db.prepare(`
      SELECT COUNT(*) AS cnt FROM overhead_zones WHERE is_active = 1 ${filters.storeId ? 'AND store_id = ?' : ''}
    `).get(...(filters.storeId ? [filters.storeId] : [])).cnt;

    const kpis = [
      {
        id: 'total_detections',
        title: 'Total RFID Detections',
        value: curAgg.total_detections || 0,
        previousValue: prevAgg.total_detections || 0,
        changePct: calcGrowthPct(curAgg.total_detections || 0, prevAgg.total_detections || 0),
        unit: 'detections',
        definition: 'Total valid overhead RFID tag-read events recorded across configured store zones.',
      },
      {
        id: 'unique_products',
        title: 'Unique Products Detected',
        value: curAgg.unique_products || 0,
        previousValue: prevAgg.unique_products || 0,
        changePct: calcGrowthPct(curAgg.unique_products || 0, prevAgg.unique_products || 0),
        unit: 'SKUs',
        definition: 'Distinct fashion items associated with one or more qualifying overhead tag reads in the period.',
      },
      {
        id: 'active_zones',
        title: 'Active Zones',
        value: curAgg.active_zones || 0,
        subValue: `of ${configuredZonesTotal} instrumented zones`,
        previousValue: prevAgg.active_zones || 0,
        changePct: calcGrowthPct(curAgg.active_zones || 0, prevAgg.active_zones || 0),
        unit: 'zones',
        definition: 'Number of configured retail zones registering overhead tag detection activity.',
      },
      {
        id: 'avg_dwell_time',
        title: 'Average Zone Dwell Time',
        value: curAgg.avg_dwell_sec || 0,
        previousValue: prevAgg.avg_dwell_sec || 0,
        changePct: calcGrowthPct(curAgg.avg_dwell_sec || 0, prevAgg.avg_dwell_sec || 0),
        unit: 'sec',
        definition: 'Average elapsed time a tagged item remains associated with a zone between entry and transition/exit.',
      },
    ];

    // Zones Overview & Floor Plan
    const zoneWhereExtra = filters.storeId ? 'WHERE oz.store_id = ?' : '';
    const zoneWhereParams = filters.storeId ? [filters.storeId] : [];
    const rawZones = db.prepare(`
      SELECT oz.*, st.name AS store_name,
             COUNT(d.id) AS detection_count,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             ROUND(COALESCE(AVG(d.dwell_sec), 0), 1) AS avg_dwell_sec,
             MAX(d.event_timestamp) AS last_detected_at
      FROM overhead_zones oz
      JOIN stores st ON st.id = oz.store_id
      LEFT JOIN overhead_detections d ON d.zone_id = oz.id AND d.id IN (
        SELECT d2.id FROM overhead_detections d2
        JOIN overhead_products p ON p.id = d2.overhead_product_id
        WHERE ${buildWhere(filters, range.startIso, range.endIso, 'd2').where}
      )
      ${zoneWhereExtra}
      GROUP BY oz.id
      ORDER BY oz.store_id ASC, oz.sort_order ASC
    `).all(...buildWhere(filters, range.startIso, range.endIso, 'd2').params, ...zoneWhereParams);

    const readersAll = db.prepare(`
      SELECT r.*, oz.name AS primary_zone_name, st.name AS store_name
      FROM overhead_readers r
      JOIN stores st ON st.id = r.store_id
      LEFT JOIN overhead_zones oz ON oz.id = r.primary_zone_id
      WHERE r.is_active = 1 ${filters.storeId ? 'AND r.store_id = ?' : ''}
      ORDER BY r.reader_code ASC
    `).all(...zoneWhereParams);

    const maxZoneDetections = Math.max(1, ...rawZones.map((z) => z.detection_count || 0));
    const zonesOverview = rawZones.map((z) => {
      const matchingReaders = readersAll.filter(
        (r) => r.store_id === z.store_id && (r.primary_zone_id === z.id || r.coverage_zone_codes.split(',').includes(z.code))
      );
      const primaryRdr = matchingReaders[0];
      const worstStatus = matchingReaders.some((r) => r.status === 'offline')
        ? 'offline'
        : matchingReaders.some((r) => r.status === 'warning')
          ? 'warning'
          : (primaryRdr?.status || 'online');
      return {
        ...z,
        reader_status: worstStatus,
        reader_codes: matchingReaders.map((r) => r.reader_code),
        intensity_ratio: Number(((z.detection_count || 0) / maxZoneDetections).toFixed(2)),
      };
    });

    // Aggregate per canonical zone name for zone comparison chart
    const zoneByNameMap = new Map();
    for (const z of zonesOverview) {
      const prev = zoneByNameMap.get(z.name);
      if (!prev) {
        zoneByNameMap.set(z.name, {
          name: z.name,
          zone_type: z.zone_type,
          detection_count: z.detection_count,
          unique_products: z.unique_products,
          dwellSum: z.avg_dwell_sec * z.detection_count,
          last_detected_at: z.last_detected_at,
          reader_status: z.reader_status,
        });
      } else {
        prev.detection_count += z.detection_count;
        prev.unique_products += z.unique_products;
        prev.dwellSum += z.avg_dwell_sec * z.detection_count;
        if (!prev.last_detected_at || (z.last_detected_at && z.last_detected_at > prev.last_detected_at)) {
          prev.last_detected_at = z.last_detected_at;
        }
      }
    }
    const zoneComparison = Array.from(zoneByNameMap.values())
      .map((z) => ({
        ...z,
        avg_dwell_sec: z.detection_count > 0 ? Number((z.dwellSum / z.detection_count).toFixed(1)) : 0,
        sharePct: curAgg.total_detections > 0 ? Number(((z.detection_count / curAgg.total_detections) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.detection_count - a.detection_count);

    // Fitting Room Analytics (Fitting Room 1 & 2 zone movement — explicitly tagged as zone activity)
    const fitStats = db.prepare(`
      SELECT
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND d.movement_type IN ('entry', 'presence') THEN 1 ELSE 0 END) AS entries,
        SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type IN ('exit', 'return_to_display') THEN 1 ELSE 0 END) AS exits,
        SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returned_to_display,
        ROUND(COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' THEN d.dwell_sec END), 0), 1) AS avg_dwell_sec,
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'men' THEN 1 ELSE 0 END) AS men_entries,
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'women' THEN 1 ELSE 0 END) AS women_entries,
        ROUND(COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'men' THEN d.dwell_sec END), 0), 1) AS men_avg_dwell,
        ROUND(COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'women' THEN d.dwell_sec END), 0), 1) AS women_avg_dwell
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      LEFT JOIN overhead_zones fz ON fz.id = d.from_zone_id
      WHERE ${curW.where}
    `).get(...curW.params);

    const fittingTrend = db.prepare(`
      SELECT substr(d.event_timestamp, 1, 10) AS date,
             SUM(CASE WHEN z.zone_type = 'fitting_room' THEN 1 ELSE 0 END) AS entries,
             SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type IN ('exit', 'return_to_display') THEN 1 ELSE 0 END) AS exits,
             SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      LEFT JOIN overhead_zones fz ON fz.id = d.from_zone_id
      WHERE ${curW.where} AND (z.zone_type = 'fitting_room' OR fz.zone_type = 'fitting_room')
      GROUP BY date
      ORDER BY date ASC
    `).all(...curW.params);

    const fittingTopItems = db.prepare(`
      SELECT p.sku, p.name, p.department, p.category_name,
             COUNT(*) AS trial_events,
             ROUND(AVG(d.dwell_sec), 1) AS avg_dwell_sec,
             SUM(CASE WHEN d.from_zone_id IS NOT NULL THEN 1 ELSE 0 END) AS traced_entries
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      WHERE ${curW.where} AND z.zone_type = 'fitting_room'
      GROUP BY p.id
      ORDER BY trial_events DESC, avg_dwell_sec DESC
      LIMIT 10
    `).all(...curW.params);

    // Product Movement Analysis (Transitions, Trend, Department split, Category split, Matrix, Top Products)
    const movementTrend = db.prepare(`
      SELECT substr(d.event_timestamp, 1, 10) AS date,
             SUM(CASE WHEN d.movement_type IN ('entry', 'exit', 'transfer', 'return_to_display') THEN 1 ELSE 0 END) AS movements,
             SUM(CASE WHEN d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY date
      ORDER BY date ASC
    `).all(...curW.params);

    const departmentActivity = db.prepare(`
      SELECT p.department,
             CASE WHEN p.department = 'men' THEN 'Men''s Wear' ELSE 'Women''s Wear' END AS label,
             COUNT(*) AS detections,
             COUNT(DISTINCT p.id) AS unique_products,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             ROUND(AVG(d.dwell_sec), 1) AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY p.department
      ORDER BY detections DESC
    `).all(...curW.params);

    const categoryActivity = db.prepare(`
      SELECT p.category_name, p.department,
             COUNT(*) AS detections,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             ROUND(AVG(d.dwell_sec), 1) AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY p.category_name, p.department
      ORDER BY detections DESC
      LIMIT 12
    `).all(...curW.params);

    const transitionMatrix = db.prepare(`
      SELECT fz.name AS from_zone, tz.name AS to_zone,
             COUNT(*) AS transitions,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men_transitions,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women_transitions,
             ROUND(AVG(d.dwell_sec), 1) AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones fz ON fz.id = d.from_zone_id
      JOIN overhead_zones tz ON tz.id = d.zone_id
      WHERE ${curW.where} AND d.from_zone_id IS NOT NULL
      GROUP BY fz.name, tz.name
      ORDER BY transitions DESC
      LIMIT 16
    `).all(...curW.params);

    const topProducts = db.prepare(`
      SELECT p.id, p.sku, p.name, p.department, p.category_name,
             COUNT(*) AS detections,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             SUM(CASE WHEN z.zone_type = 'fitting_room' THEN 1 ELSE 0 END) AS fitting_visits,
             SUM(CASE WHEN d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns,
             ROUND(AVG(d.dwell_sec), 1) AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      WHERE ${curW.where}
      GROUP BY p.id
      ORDER BY movements DESC, detections DESC
      LIMIT 10
    `).all(...curW.params);

    // Hourly & Reader-wise Performance
    const rawHours = db.prepare(`
      SELECT CAST(strftime('%H', d.event_timestamp) AS INTEGER) AS hour_utc,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY hour_utc
      ORDER BY hour_utc ASC
    `).all(...curW.params);
    const hourMap = new Map(rawHours.map((h) => [h.hour_utc, h.detections]));
    const peakHours = Array.from({ length: 24 }, (_, hr) => ({
      hour: hr,
      label: `${String(hr).padStart(2, '0')}:00`,
      detections: hourMap.get(hr) || 0,
    }));

    const timeMatrix = db.prepare(`
      SELECT CAST(strftime('%w', d.event_timestamp) AS INTEGER) AS dow,
             CAST(strftime('%H', d.event_timestamp) AS INTEGER) AS hour,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY dow, hour
    `).all(...curW.params);

    const readerPerformance = db.prepare(`
      SELECT r.id, r.reader_code, r.name, r.model, r.status, r.antenna_beams, r.mount_height_m,
             r.coverage_zone_codes, r.is_simulated, r.last_heartbeat_at,
             oz.name AS primary_zone_name, st.name AS store_name,
             COUNT(d.id) AS detections,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             ROUND(COALESCE(AVG(d.dwell_sec), 0), 1) AS avg_dwell_sec,
             MAX(d.event_timestamp) AS last_detected_at
      FROM overhead_readers r
      JOIN stores st ON st.id = r.store_id
      LEFT JOIN overhead_zones oz ON oz.id = r.primary_zone_id
      LEFT JOIN overhead_detections d ON d.reader_id = r.id AND d.id IN (
        SELECT d2.id FROM overhead_detections d2
        JOIN overhead_products p ON p.id = d2.overhead_product_id
        WHERE ${buildWhere(filters, range.startIso, range.endIso, 'd2').where}
      )
      WHERE r.is_active = 1 ${filters.storeId ? 'AND r.store_id = ?' : ''}
      GROUP BY r.id
      ORDER BY detections DESC, r.reader_code ASC
    `).all(...buildWhere(filters, range.startIso, range.endIso, 'd2').params, ...zoneWhereParams);

    const recentDetections = db.prepare(`
      SELECT d.id, d.detection_uid, d.epc, d.reader_code, d.movement_type, d.dwell_sec, d.read_count, d.rssi,
             d.event_timestamp, d.is_simulated,
             p.sku, p.name AS product_name, p.department, p.category_name,
             z.name AS zone_name, fz.name AS from_zone_name, st.name AS store_name
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      LEFT JOIN overhead_zones fz ON fz.id = d.from_zone_id
      JOIN stores st ON st.id = d.store_id
      WHERE ${curW.where}
      ORDER BY d.event_timestamp DESC, d.id DESC
      LIMIT 50
    `).all(...curW.params);

    const curSessionsAgg = db.prepare(`
      SELECT COUNT(*) AS cnt,
             ROUND(COALESCE(AVG(session_dwell_sec), 0), 1) AS avg_duration_sec
      FROM (
        SELECT AVG(d.dwell_sec) AS session_dwell_sec
        FROM overhead_detections d
        JOIN overhead_products p ON p.id = d.overhead_product_id
        WHERE ${curW.where}
        GROUP BY d.overhead_product_id, d.zone_id, substr(d.event_timestamp, 1, 13)
      )
    `).get(...curW.params);

    const prevSessionsAgg = db.prepare(`
      SELECT COUNT(*) AS cnt,
             ROUND(COALESCE(AVG(session_dwell_sec), 0), 1) AS avg_duration_sec
      FROM (
        SELECT AVG(d.dwell_sec) AS session_dwell_sec
        FROM overhead_detections d
        JOIN overhead_products p ON p.id = d.overhead_product_id
        WHERE ${prevW.where}
        GROUP BY d.overhead_product_id, d.zone_id, substr(d.event_timestamp, 1, 13)
      )
    `).get(...prevW.params);

    const qualifiedZoneSessions = curSessionsAgg.cnt || 0;
    const prevQualifiedSessions = prevSessionsAgg.cnt || 0;
    const avgSessionDurationSec = curSessionsAgg.avg_duration_sec || 0;
    const prevAvgSessionDurationSec = prevSessionsAgg.avg_duration_sec || 0;

    const overviewKpis = [
      {
        id: 'total_detections',
        title: 'Total RFID Detections',
        value: curAgg.total_detections || 0,
        previousValue: prevAgg.total_detections || 0,
        changePct: calcGrowthPct(curAgg.total_detections || 0, prevAgg.total_detections || 0),
        unit: 'reads',
        definition: 'Raw overhead RFID tag reads captured across active readers in the selected range.',
      },
      {
        id: 'unique_tags',
        title: 'Unique RFID Tags',
        value: curAgg.unique_tags || 0,
        previousValue: prevAgg.unique_tags || 0,
        changePct: calcGrowthPct(curAgg.unique_tags || 0, prevAgg.unique_tags || 0),
        unit: 'tags',
        definition: 'Distinct EPC tags read within the selected boutique, zone, and time period.',
      },
      {
        id: 'qualified_sessions',
        title: 'Qualified Interaction Sessions',
        value: qualifiedZoneSessions,
        previousValue: prevQualifiedSessions,
        changePct: calcGrowthPct(qualifiedZoneSessions, prevQualifiedSessions),
        unit: 'sessions',
        definition: 'Deduplicated product-zone-hour engagement sessions (repeated pings are not inflated).',
      },
      {
        id: 'avg_interaction_duration',
        title: 'Average Interaction Duration',
        value: avgSessionDurationSec,
        previousValue: prevAvgSessionDurationSec,
        changePct: calcGrowthPct(avgSessionDurationSec, prevAvgSessionDurationSec),
        unit: 'sec',
        definition: 'Average dwell duration across qualified overhead interaction sessions.',
      },
    ];

    const storesList = db.prepare('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC').all();
    const categoriesList = db.prepare('SELECT id, department, name FROM product_categories WHERE is_active = 1 ORDER BY department, sort_order').all();

    return {
      hardwareReference: {
        vendor: 'i-TEK RFID',
        model: 'Skanixa ZX-OH – Overhead RFID System',
        positioningDisclaimer: 'Ceiling beam telemetry tracks zone-level presence, entries, and transitions; it does not claim millimeter X/Y triangulation.',
      },
      range,
      dataNotice: {
        simulationEnabled: isSimulationEnabled(),
        containsSimulatedData: (curAgg.simulated_count || 0) > 0,
        simulatedDetectionsCount: curAgg.simulated_count || 0,
        liveDetectionsCount: curAgg.live_count || 0,
        totalDetectionsCount: curAgg.total_detections || 0,
        qualifiedZoneSessions,
      },
      kpis,
      overviewKpis,
      zonesOverview,
      recentDetections,
      zonePerformance: {
        comparison: zoneComparison,
        highestZones: zoneComparison.slice(0, 3),
        lowestZones: [...zoneComparison].reverse().slice(0, 3),
        peakHours,
        timeMatrix,
        readerPerformance,
      },
      fittingRoom: {
        summary: {
          entries: fitStats.entries || 0,
          exits: fitStats.exits || 0,
          returnedToDisplay: fitStats.returned_to_display || 0,
          avgDwellSec: fitStats.avg_dwell_sec || 0,
          menEntries: fitStats.men_entries || 0,
          womenEntries: fitStats.women_entries || 0,
          menAvgDwellSec: fitStats.men_avg_dwell || 0,
          womenAvgDwellSec: fitStats.women_avg_dwell || 0,
        },
        note: 'Fitting-room counts reflect overhead product movement into and out of Fitting Room 1 & 2 zones and do not verify garment try-ons.',
        trend: fittingTrend,
        topItems: fittingTopItems,
      },
      movement: {
        trend: movementTrend,
        departmentActivity,
        categoryActivity,
        transitionMatrix,
        topProducts,
      },
      definitions: OVERHEAD_DEFINITIONS,
      filtersMeta: {
        stores: storesList,
        zones: zonesOverview,
        categories: categoriesList,
        readers: readersAll,
      },
    };
  }

  return {
    ensureOverheadSeeded,
    toggleSimulation,
    ingestLiveEvent,
    getOverheadAnalytics,
  };
}
