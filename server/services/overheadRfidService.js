import { ensureAsyncDb } from '../db/connection.js';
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
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const round1 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 1)` : `ROUND(${expr}, 1)`);

  async function isSimulationEnabled() {
    const row = await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'overhead_simulation_enabled'`);
    return row ? row.setting_value === 'true' : true;
  }

  async function ensureZonesAndReaders(tx, storeId, storeCode, storeIdx) {
    const insertZoneSql = `
      INSERT INTO overhead_zones (
        store_id, code, name, zone_type, department_focus, layout_x, layout_y, layout_w, layout_h, sort_order, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT DO NOTHING
    `;
    for (const z of OVERHEAD_ZONE_SPECS) {
      await tx.run(insertZoneSql, [storeId, z.code, z.name, z.zoneType, z.departmentFocus, z.x, z.y, z.w, z.h, z.sort]);
    }

    const zoneRows = await tx.all('SELECT * FROM overhead_zones WHERE store_id = ? ORDER BY sort_order ASC', [storeId]);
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

    const insertReaderSql = `
      INSERT INTO overhead_readers (
        reader_code, name, model, store_id, primary_zone_id, coverage_zone_codes,
        antenna_beams, mount_height_m, status, is_simulated, last_heartbeat_at, is_active
      ) VALUES (?, ?, 'i-TEK SkaniXa ZX-OH', ?, ?, ?, 4, 3.6, ?, 1, ?, 1)
      ON CONFLICT DO NOTHING
    `;
    for (const r of readerDefs) {
      await tx.run(insertReaderSql, [r[0], r[1], storeId, r[2], r[3], r[4], r[5]]);
    }

    const readerRows = await tx.all('SELECT * FROM overhead_readers WHERE store_id = ?', [storeId]);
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

  async function generateMockCatalogAndHistory({ days = 42 } = {}) {
    const stores = await adb.all('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC');
    if (stores.length === 0) return { productsCount: 0, detectionsCount: 0 };

    const categories = await adb.all('SELECT id, department, name, slug FROM product_categories WHERE is_active = 1 ORDER BY department, sort_order');
    const menCats = categories.filter((c) => c.department === 'men');
    const womenCats = categories.filter((c) => c.department === 'women');
    if (menCats.length === 0 || womenCats.length === 0) return { productsCount: 0, detectionsCount: 0 };

    const rand = createSeededRng(772026);
    let productsCount = 0;
    let detectionsCount = 0;

    await adb.transaction(async (tx) => {
      const storeMetaList = [];
      for (let idx = 0; idx < stores.length; idx += 1) {
        const st = stores[idx];
        storeMetaList.push({
          store: st,
          ...(await ensureZonesAndReaders(tx, st.id, st.code, idx)),
        });
      }

      // Seed 360 deterministic tagged fashion products (180 Men's + 180 Women's) if missing
      const existingProdRow = await tx.get('SELECT COUNT(*) AS cnt FROM overhead_products WHERE is_simulated = 1');
      if (Number(existingProdRow?.cnt || 0) < 360) {
        const insertProdSql = `
          INSERT INTO overhead_products (
            sku, epc, name, department, category_id, category_name, store_id, home_zone_id, is_premium, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT DO NOTHING
        `;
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
          await tx.run(insertProdSql, [sku, epc, name, dept, cat.id, cat.name, sMeta.store.id, homeZoneId, isPremium]);
        }
      }

      const prodRows = await tx.all('SELECT * FROM overhead_products WHERE is_simulated = 1 ORDER BY id ASC');
      productsCount = prodRows.length;

      // Skip heavy telemetry generation if simulated detections already populated
      const existingDetRow = await tx.get('SELECT COUNT(*) AS cnt FROM overhead_detections WHERE is_simulated = 1');
      if (Number(existingDetRow?.cnt || 0) === 0 && prodRows.length > 0) {
        const insertDetSql = `
          INSERT INTO overhead_detections (
            detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
            reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT DO NOTHING
        `;
        const insertDet = {
          run: (...args) => tx.run(insertDetSql, args),
        };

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
            await insertDet.run(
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
                await insertDet.run(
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
                      await insertDet.run(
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
                      await insertDet.run(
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
                      await insertDet.run(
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
                  await insertDet.run(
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

  async function ensureOverheadSeeded() {
    if (!(await isSimulationEnabled())) return { enabled: false };
    const zoneCnt = Number((await adb.get('SELECT COUNT(*) AS cnt FROM overhead_zones'))?.cnt || 0);
    const prodCnt = Number((await adb.get('SELECT COUNT(*) AS cnt FROM overhead_products'))?.cnt || 0);
    const detCnt = Number((await adb.get('SELECT COUNT(*) AS cnt FROM overhead_detections WHERE is_simulated = 1'))?.cnt || 0);
    if (zoneCnt === 0 || prodCnt < 300 || detCnt === 0) {
      return { enabled: true, seeded: await generateMockCatalogAndHistory({ days: 42 }) };
    }
    return { enabled: true, alreadySeeded: true };
  }

  async function toggleSimulation({ enabled, action = 'toggle', count = 12, department = '', scenario = 'mixed' } = {}) {
    const nextVal = enabled !== undefined ? (enabled ? 'true' : 'false') : ((await isSimulationEnabled()) ? 'true' : 'false');
    await adb.run(
      `
      INSERT INTO system_settings (setting_key, setting_value, value_type, category, description)
      VALUES ('overhead_simulation_enabled', ?, 'boolean', 'rfid', 'Enable overhead RFID mock telemetry')
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = ?
    `,
      [nextVal, new Date().toISOString()]
    );

    if (nextVal === 'false') {
      const removed = (await adb.run('DELETE FROM overhead_detections WHERE is_simulated = 1')).changes;
      return { enabled: false, removedSimulatedDetections: removed };
    }

    if (action === 'reseed') {
      await adb.run('DELETE FROM overhead_detections WHERE is_simulated = 1');
      const seeded = await generateMockCatalogAndHistory({ days: 42 });
      return { enabled: true, reseeded: seeded };
    }

    if (action === 'emit') {
      await ensureOverheadSeeded();
      const safeDept = department === 'men' || department === 'women' ? department : '';
      const limitCount = Math.min(50, Math.max(1, Number(count) || 12));
      const items = safeDept
        ? await adb.all('SELECT * FROM overhead_products WHERE is_simulated = 1 AND department = ? ORDER BY RANDOM() LIMIT ?', [safeDept, limitCount])
        : await adb.all('SELECT * FROM overhead_products WHERE is_simulated = 1 ORDER BY RANDOM() LIMIT ?', [limitCount]);
      const nowMs = Date.now();
      let inserted = 0;
      const sampleEvents = [];
      await adb.transaction(async (tx) => {
        const insertDetSql = `
          INSERT INTO overhead_detections (
            detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
            reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `;
        for (let idx = 0; idx < items.length; idx += 1) {
          const item = items[idx];
          const allZones = await tx.all('SELECT * FROM overhead_zones WHERE store_id = ?', [item.store_id]);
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
          const rdr = await tx.get(
            `SELECT * FROM overhead_readers WHERE store_id = ? AND (primary_zone_id = ? OR coverage_zone_codes ${likeOp} ?) LIMIT 1`,
            [item.store_id, targetZ?.id, `%${targetZ?.code}%`]
          );
          if (!targetZ || !rdr) continue;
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
          await tx.run(insertDetSql, [
            uid, item.id, item.epc, item.store_id, targetZ.id, item.home_zone_id,
            rdr.id, rdr.reader_code, mv, dwellSec, 3, -49.5, tsIso,
          ]);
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
        }
      });
      return { enabled: true, emitted: inserted, department: safeDept || 'all', scenario, sampleEvents };
    }

    const res = await ensureOverheadSeeded();
    return { enabled: true, ...res };
  }

  async function ingestLiveEvent({ epc, readerCode, zoneCode, dwellSec = 45, movementType = 'presence', rssi = -52, timestamp } = {}) {
    const prod = await adb.get('SELECT * FROM overhead_products WHERE epc = ?', [String(epc || '').toUpperCase()]);
    const reader = await adb.get('SELECT * FROM overhead_readers WHERE reader_code = ?', [readerCode]);
    const zone = await adb.get('SELECT * FROM overhead_zones WHERE store_id = ? AND code = ?', [
      reader?.store_id || prod?.store_id,
      zoneCode,
    ]);
    if (!prod || !reader || !zone) {
      return { accepted: false, reason: 'Unknown overhead product EPC, readerCode, or zoneCode' };
    }
    const uid = `OH-HW-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await adb.run(
      `
      INSERT INTO overhead_detections (
        detection_uid, overhead_product_id, epc, store_id, zone_id, from_zone_id,
        reader_id, reader_code, movement_type, dwell_sec, read_count, rssi, event_timestamp, is_simulated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
    `,
      [uid, prod.id, prod.epc, zone.store_id, zone.id, prod.home_zone_id, reader.id, reader.reader_code, movementType, Number(dwellSec) || 0, rssi, timestamp || new Date().toISOString()]
    );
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

  async function getOverheadAnalytics(rawFilters = {}, authUser = null) {
    await ensureOverheadSeeded();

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

    const curAggRaw = await adb.get(`
      SELECT COUNT(*) AS total_detections,
             COUNT(DISTINCT d.epc) AS unique_tags,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             COUNT(DISTINCT d.zone_id) AS active_zones,
             ${round1('COALESCE(AVG(d.dwell_sec), 0)')} AS avg_dwell_sec,
             SUM(CASE WHEN d.is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_count,
             SUM(CASE WHEN d.is_simulated = 0 THEN 1 ELSE 0 END) AS live_count
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
    `, curW.params);
    const curAgg = {
      total_detections: Number(curAggRaw?.total_detections || 0),
      unique_tags: Number(curAggRaw?.unique_tags || 0),
      unique_products: Number(curAggRaw?.unique_products || 0),
      active_zones: Number(curAggRaw?.active_zones || 0),
      avg_dwell_sec: Number(curAggRaw?.avg_dwell_sec || 0),
      simulated_count: Number(curAggRaw?.simulated_count || 0),
      live_count: Number(curAggRaw?.live_count || 0),
    };

    const prevAggRaw = await adb.get(`
      SELECT COUNT(*) AS total_detections,
             COUNT(DISTINCT d.epc) AS unique_tags,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             COUNT(DISTINCT d.zone_id) AS active_zones,
             ${round1('COALESCE(AVG(d.dwell_sec), 0)')} AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${prevW.where}
    `, prevW.params);
    const prevAgg = {
      total_detections: Number(prevAggRaw?.total_detections || 0),
      unique_tags: Number(prevAggRaw?.unique_tags || 0),
      unique_products: Number(prevAggRaw?.unique_products || 0),
      active_zones: Number(prevAggRaw?.active_zones || 0),
      avg_dwell_sec: Number(prevAggRaw?.avg_dwell_sec || 0),
    };

    const configuredZonesRow = await adb.get(`
      SELECT COUNT(*) AS cnt FROM overhead_zones WHERE is_active = 1 ${filters.storeId ? 'AND store_id = ?' : ''}
    `, filters.storeId ? [filters.storeId] : []);
    const configuredZonesTotal = Number(configuredZonesRow?.cnt || 0);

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
    const zoneDetectionsFilter = buildWhere(filters, range.startIso, range.endIso, 'd2');
    const rawZones = (await adb.all(`
      SELECT oz.*, st.name AS store_name,
             COUNT(d.id) AS detection_count,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             ${round1('COALESCE(AVG(d.dwell_sec), 0)')} AS avg_dwell_sec,
             MAX(d.event_timestamp) AS last_detected_at
      FROM overhead_zones oz
      JOIN stores st ON st.id = oz.store_id
      LEFT JOIN overhead_detections d ON d.zone_id = oz.id AND d.id IN (
        SELECT d2.id FROM overhead_detections d2
        JOIN overhead_products p ON p.id = d2.overhead_product_id
        WHERE ${zoneDetectionsFilter.where}
      )
      ${zoneWhereExtra}
      GROUP BY oz.id, st.name
      ORDER BY oz.store_id ASC, oz.sort_order ASC
    `, [...zoneDetectionsFilter.params, ...zoneWhereParams])).map((z) => ({
      ...z,
      detection_count: Number(z.detection_count || 0),
      unique_products: Number(z.unique_products || 0),
      avg_dwell_sec: Number(z.avg_dwell_sec || 0),
    }));

    const readersAll = await adb.all(`
      SELECT r.*, oz.name AS primary_zone_name, st.name AS store_name
      FROM overhead_readers r
      JOIN stores st ON st.id = r.store_id
      LEFT JOIN overhead_zones oz ON oz.id = r.primary_zone_id
      WHERE r.is_active = 1 ${filters.storeId ? 'AND r.store_id = ?' : ''}
      ORDER BY r.reader_code ASC
    `, zoneWhereParams);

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
    const fitStatsRaw = await adb.get(`
      SELECT
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND d.movement_type IN ('entry', 'presence') THEN 1 ELSE 0 END) AS entries,
        SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type IN ('exit', 'return_to_display') THEN 1 ELSE 0 END) AS exits,
        SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returned_to_display,
        ${round1("COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' THEN d.dwell_sec END), 0)")} AS avg_dwell_sec,
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'men' THEN 1 ELSE 0 END) AS men_entries,
        SUM(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'women' THEN 1 ELSE 0 END) AS women_entries,
        ${round1("COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'men' THEN d.dwell_sec END), 0)")} AS men_avg_dwell,
        ${round1("COALESCE(AVG(CASE WHEN z.zone_type = 'fitting_room' AND p.department = 'women' THEN d.dwell_sec END), 0)")} AS women_avg_dwell
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      LEFT JOIN overhead_zones fz ON fz.id = d.from_zone_id
      WHERE ${curW.where}
    `, curW.params);
    const fitStats = {
      entries: Number(fitStatsRaw?.entries || 0),
      exits: Number(fitStatsRaw?.exits || 0),
      returned_to_display: Number(fitStatsRaw?.returned_to_display || 0),
      avg_dwell_sec: Number(fitStatsRaw?.avg_dwell_sec || 0),
      men_entries: Number(fitStatsRaw?.men_entries || 0),
      women_entries: Number(fitStatsRaw?.women_entries || 0),
      men_avg_dwell: Number(fitStatsRaw?.men_avg_dwell || 0),
      women_avg_dwell: Number(fitStatsRaw?.women_avg_dwell || 0),
    };

    const fittingTrend = (await adb.all(`
      SELECT substr(d.event_timestamp, 1, 10) AS date,
             SUM(CASE WHEN z.zone_type = 'fitting_room' THEN 1 ELSE 0 END) AS entries,
             SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type IN ('exit', 'return_to_display') THEN 1 ELSE 0 END) AS exits,
             SUM(CASE WHEN fz.zone_type = 'fitting_room' AND d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      LEFT JOIN overhead_zones fz ON fz.id = d.from_zone_id
      WHERE ${curW.where} AND (z.zone_type = 'fitting_room' OR fz.zone_type = 'fitting_room')
      GROUP BY substr(d.event_timestamp, 1, 10)
      ORDER BY date ASC
    `, curW.params)).map((r) => ({
      ...r,
      entries: Number(r.entries || 0),
      exits: Number(r.exits || 0),
      returns: Number(r.returns || 0),
    }));

    const fittingTopItems = (await adb.all(`
      SELECT p.sku, p.name, p.department, p.category_name,
             COUNT(*) AS trial_events,
             ${round1('AVG(d.dwell_sec)')} AS avg_dwell_sec,
             SUM(CASE WHEN d.from_zone_id IS NOT NULL THEN 1 ELSE 0 END) AS traced_entries
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      WHERE ${curW.where} AND z.zone_type = 'fitting_room'
      GROUP BY p.id, p.sku, p.name, p.department, p.category_name
      ORDER BY trial_events DESC, avg_dwell_sec DESC
      LIMIT 10
    `, curW.params)).map((r) => ({
      ...r,
      trial_events: Number(r.trial_events || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
      traced_entries: Number(r.traced_entries || 0),
    }));

    // Product Movement Analysis (Transitions, Trend, Department split, Category split, Matrix, Top Products)
    const movementTrend = (await adb.all(`
      SELECT substr(d.event_timestamp, 1, 10) AS date,
             SUM(CASE WHEN d.movement_type IN ('entry', 'exit', 'transfer', 'return_to_display') THEN 1 ELSE 0 END) AS movements,
             SUM(CASE WHEN d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY substr(d.event_timestamp, 1, 10)
      ORDER BY date ASC
    `, curW.params)).map((r) => ({
      ...r,
      movements: Number(r.movements || 0),
      returns: Number(r.returns || 0),
      detections: Number(r.detections || 0),
    }));

    const departmentActivity = (await adb.all(`
      SELECT p.department,
             CASE WHEN p.department = 'men' THEN 'Men''s Wear' ELSE 'Women''s Wear' END AS label,
             COUNT(*) AS detections,
             COUNT(DISTINCT p.id) AS unique_products,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             ${round1('AVG(d.dwell_sec)')} AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY p.department
      ORDER BY detections DESC
    `, curW.params)).map((r) => ({
      ...r,
      detections: Number(r.detections || 0),
      unique_products: Number(r.unique_products || 0),
      movements: Number(r.movements || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
    }));

    const categoryActivity = (await adb.all(`
      SELECT p.category_name, p.department,
             COUNT(*) AS detections,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             ${round1('AVG(d.dwell_sec)')} AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY p.category_name, p.department
      ORDER BY detections DESC
      LIMIT 12
    `, curW.params)).map((r) => ({
      ...r,
      detections: Number(r.detections || 0),
      movements: Number(r.movements || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
    }));

    const transitionMatrix = (await adb.all(`
      SELECT fz.name AS from_zone, tz.name AS to_zone,
             COUNT(*) AS transitions,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men_transitions,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women_transitions,
             ${round1('AVG(d.dwell_sec)')} AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones fz ON fz.id = d.from_zone_id
      JOIN overhead_zones tz ON tz.id = d.zone_id
      WHERE ${curW.where} AND d.from_zone_id IS NOT NULL
      GROUP BY fz.name, tz.name
      ORDER BY transitions DESC
      LIMIT 16
    `, curW.params)).map((r) => ({
      ...r,
      transitions: Number(r.transitions || 0),
      men_transitions: Number(r.men_transitions || 0),
      women_transitions: Number(r.women_transitions || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
    }));

    const topProducts = (await adb.all(`
      SELECT p.id, p.sku, p.name, p.department, p.category_name,
             COUNT(*) AS detections,
             SUM(CASE WHEN d.movement_type != 'presence' THEN 1 ELSE 0 END) AS movements,
             SUM(CASE WHEN z.zone_type = 'fitting_room' THEN 1 ELSE 0 END) AS fitting_visits,
             SUM(CASE WHEN d.movement_type = 'return_to_display' THEN 1 ELSE 0 END) AS returns,
             ${round1('AVG(d.dwell_sec)')} AS avg_dwell_sec
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      JOIN overhead_zones z ON z.id = d.zone_id
      WHERE ${curW.where}
      GROUP BY p.id, p.sku, p.name, p.department, p.category_name
      ORDER BY movements DESC, detections DESC
      LIMIT 10
    `, curW.params)).map((r) => ({
      ...r,
      detections: Number(r.detections || 0),
      movements: Number(r.movements || 0),
      fitting_visits: Number(r.fitting_visits || 0),
      returns: Number(r.returns || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
    }));

    // Hourly & Reader-wise Performance
    const hourExpr = adb.dialect === 'postgres'
      ? "EXTRACT(HOUR FROM d.event_timestamp::timestamptz)::int"
      : "CAST(strftime('%H', d.event_timestamp) AS INTEGER)";
    const dowExpr = adb.dialect === 'postgres'
      ? "EXTRACT(DOW FROM d.event_timestamp::timestamptz)::int"
      : "CAST(strftime('%w', d.event_timestamp) AS INTEGER)";

    const rawHours = await adb.all(`
      SELECT ${hourExpr} AS hour_utc,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY ${hourExpr}
      ORDER BY hour_utc ASC
    `, curW.params);
    const hourMap = new Map(rawHours.map((h) => [Number(h.hour_utc), Number(h.detections || 0)]));
    const peakHours = Array.from({ length: 24 }, (_, hr) => ({
      hour: hr,
      label: `${String(hr).padStart(2, '0')}:00`,
      detections: hourMap.get(hr) || 0,
    }));

    const timeMatrix = (await adb.all(`
      SELECT ${dowExpr} AS dow,
             ${hourExpr} AS hour,
             COUNT(*) AS detections
      FROM overhead_detections d
      JOIN overhead_products p ON p.id = d.overhead_product_id
      WHERE ${curW.where}
      GROUP BY ${dowExpr}, ${hourExpr}
    `, curW.params)).map((r) => ({
      dow: Number(r.dow),
      hour: Number(r.hour),
      detections: Number(r.detections || 0),
    }));

    const readerDetectionsFilter = buildWhere(filters, range.startIso, range.endIso, 'd2');
    const readerPerformance = (await adb.all(`
      SELECT r.id, r.reader_code, r.name, r.model, r.status, r.antenna_beams, r.mount_height_m,
             r.coverage_zone_codes, r.is_simulated, r.last_heartbeat_at,
             oz.name AS primary_zone_name, st.name AS store_name,
             COUNT(d.id) AS detections,
             COUNT(DISTINCT d.overhead_product_id) AS unique_products,
             ${round1('COALESCE(AVG(d.dwell_sec), 0)')} AS avg_dwell_sec,
             MAX(d.event_timestamp) AS last_detected_at
      FROM overhead_readers r
      JOIN stores st ON st.id = r.store_id
      LEFT JOIN overhead_zones oz ON oz.id = r.primary_zone_id
      LEFT JOIN overhead_detections d ON d.reader_id = r.id AND d.id IN (
        SELECT d2.id FROM overhead_detections d2
        JOIN overhead_products p ON p.id = d2.overhead_product_id
        WHERE ${readerDetectionsFilter.where}
      )
      WHERE r.is_active = 1 ${filters.storeId ? 'AND r.store_id = ?' : ''}
      GROUP BY r.id, r.reader_code, r.name, r.model, r.status, r.antenna_beams, r.mount_height_m,
               r.coverage_zone_codes, r.is_simulated, r.last_heartbeat_at, oz.name, st.name
      ORDER BY detections DESC, r.reader_code ASC
    `, [...readerDetectionsFilter.params, ...zoneWhereParams])).map((r) => ({
      ...r,
      detections: Number(r.detections || 0),
      unique_products: Number(r.unique_products || 0),
      avg_dwell_sec: Number(r.avg_dwell_sec || 0),
    }));

    const recentDetections = await adb.all(`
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
    `, curW.params);

    const curSessionsAggRaw = await adb.get(`
      SELECT COUNT(*) AS cnt,
             ${round1('COALESCE(AVG(session_dwell_sec), 0)')} AS avg_duration_sec
      FROM (
        SELECT AVG(d.dwell_sec) AS session_dwell_sec
        FROM overhead_detections d
        JOIN overhead_products p ON p.id = d.overhead_product_id
        WHERE ${curW.where}
        GROUP BY d.overhead_product_id, d.zone_id, substr(d.event_timestamp, 1, 13)
      ) sub
    `, curW.params);

    const prevSessionsAggRaw = await adb.get(`
      SELECT COUNT(*) AS cnt,
             ${round1('COALESCE(AVG(session_dwell_sec), 0)')} AS avg_duration_sec
      FROM (
        SELECT AVG(d.dwell_sec) AS session_dwell_sec
        FROM overhead_detections d
        JOIN overhead_products p ON p.id = d.overhead_product_id
        WHERE ${prevW.where}
        GROUP BY d.overhead_product_id, d.zone_id, substr(d.event_timestamp, 1, 13)
      ) sub
    `, prevW.params);

    const qualifiedZoneSessions = Number(curSessionsAggRaw?.cnt || 0);
    const prevQualifiedSessions = Number(prevSessionsAggRaw?.cnt || 0);
    const avgSessionDurationSec = Number(curSessionsAggRaw?.avg_duration_sec || 0);
    const prevAvgSessionDurationSec = Number(prevSessionsAggRaw?.avg_duration_sec || 0);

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

    const storesList = await adb.all('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC');
    const categoriesList = await adb.all('SELECT id, department, name FROM product_categories WHERE is_active = 1 ORDER BY department, sort_order');

    return {
      hardwareReference: {
        vendor: 'i-TEK RFID',
        model: 'Skanixa ZX-OH – Overhead RFID System',
        positioningDisclaimer: 'Ceiling beam telemetry tracks zone-level presence, entries, and transitions; it does not claim millimeter X/Y triangulation.',
      },
      range,
      dataNotice: {
        simulationEnabled: await isSimulationEnabled(),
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
