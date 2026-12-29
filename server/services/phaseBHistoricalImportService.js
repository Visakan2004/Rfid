import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ensureAsyncDb } from '../db/connection.js';
import { getSessionizationRulesAsync, classifyDuration } from './sessionizationService.js';

const require = createRequire(import.meta.url);
const ExcelJS = require('exceljs');

const DEPT_MAP = {
  mens: 'men',
  men: 'men',
  womens: 'women',
  women: 'women',
  boys: 'boys',
  boy: 'boys',
  girls: 'girls',
  girl: 'girls',
  baby: 'baby',
};

const DEPT_SALES_ZONE_CODE = {
  men: 'Z01',
  women: 'Z02',
  boys: 'Z07',
  girls: 'Z08',
  baby: 'Z09',
};

function cellScalar(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (rawVal instanceof Date) return rawVal.toISOString();
  if (typeof rawVal === 'object') {
    if ('result' in rawVal) return rawVal.result === null || rawVal.result === undefined ? '' : String(rawVal.result).trim();
    if ('richText' in rawVal && Array.isArray(rawVal.richText)) {
      return rawVal.richText.map((r) => r.text || '').join('').trim();
    }
    if ('text' in rawVal) return String(rawVal.text || '').trim();
    return '';
  }
  return String(rawVal).trim();
}

function toIsoTimestamp(rawVal) {
  if (rawVal instanceof Date) return rawVal.toISOString();
  const str = cellScalar(rawVal);
  if (!str) return null;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function toDateOnly(rawVal) {
  const iso = toIsoTimestamp(rawVal);
  if (iso) return iso.slice(0, 10);
  const str = cellScalar(rawVal);
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  return null;
}

function readSheetRows(workbook, sheetName) {
  const ws = workbook.getWorksheet(sheetName);
  if (!ws) throw new Error(`Required worksheet "${sheetName}" not found in workbook.`);
  const headers = [];
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber] = cellScalar(cell.value);
  });
  const rows = [];
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const obj = { _rowNum: r };
    let nonEmpty = false;
    for (let c = 1; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      const raw = row.getCell(c).value;
      const val = raw instanceof Date ? raw : cellScalar(raw);
      if (val !== '' && val !== null && val !== undefined) nonEmpty = true;
      obj[key] = val;
    }
    if (nonEmpty) rows.push(obj);
  }
  return rows;
}

function parseAntennaPort(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  const n = digits ? Number(digits) : 1;
  return Number.isInteger(n) && n >= 1 && n <= 32 ? n : 1;
}

function mapReaderEventType(rawType) {
  switch (String(rawType || '').trim().toUpperCase()) {
    case 'TAG_REPEATED':
      return { eventType: 'repeat', status: 'duplicate' };
    case 'TAG_ZONE_CHANGED':
      return { eventType: 'zone_transition', status: 'processed' };
    case 'TAG_EXITED':
      return { eventType: 'exit', status: 'processed' };
    case 'TAG_SEEN':
    default:
      return { eventType: 'detection', status: 'processed' };
  }
}

export async function importPhaseBHistoricalData(db, filePath, { importedBy = null, importedByEmail = 'system@stylehub.local' } = {}) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Workbook not found: ${filePath}`);
  }
  const adb = ensureAsyncDb(db);
  const nowUtcExpr =
    adb.dialect === 'postgres'
      ? `to_char(timezone('UTC', NOW()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const readerEventRows = readSheetRows(workbook, 'Reader_Events');
  const mirrorSessionRows = readSheetRows(workbook, 'Mirror_Sessions');
  const mirrorEventRows = readSheetRows(workbook, 'Mirror_Events');
  const posSalesRows = readSheetRows(workbook, 'POS_Sales');
  const deviceConfigRows = readSheetRows(workbook, 'Device_Config');
  const simulationConfigRows = readSheetRows(workbook, 'Simulation_Config');
  const dailySummaryRows = readSheetRows(workbook, 'Daily_Summary');

  const store = await adb.get(`SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`);
  if (!store) throw new Error('StyleHub Fashion Store record not found.');

  // Load Store Zones by code
  const zoneByCode = new Map(
    (await adb.all(`SELECT id, code, name, zone_type FROM store_zones WHERE store_id = ? AND deleted_at IS NULL`, [store.id])).map((z) => [z.code, z])
  );
  const requireZone = (code) => {
    const z = zoneByCode.get(code);
    if (!z) throw new Error(`Required store zone "${code}" not found on ${store.name}.`);
    return z;
  };

  // Validate required single-store zones
  const z01 = requireZone('Z01');
  const z02 = requireZone('Z02');
  const z03 = requireZone('Z03');
  const z04 = requireZone('Z04');
  const z05 = requireZone('Z05');
  const z06 = requireZone('Z06');
  const z07 = requireZone('Z07');
  const z08 = requireZone('Z08');
  const z09 = requireZone('Z09');
  const z10 = requireZone('Z10');
  const z11 = requireZone('Z11');

  // Preload Phase A EPC & SKU mappings
  const epcMap = new Map();
  for (const t of await adb.all(`
    SELECT t.id, t.epc, t.product_id, t.variant_id, t.variant_code, t.sku, t.zone_id, p.department
    FROM rfid_tags t
    JOIN products p ON p.id = t.product_id
    WHERE t.status != 'retired' AND p.deleted_at IS NULL
  `)) {
    epcMap.set(t.epc, t);
  }

  const variantBySku = new Map();
  for (const v of await adb.all(`
    SELECT v.id, v.variant_id, v.product_id, v.sku, v.color, v.size, v.selling_price_inr, p.department
    FROM product_variants v
    JOIN products p ON p.id = v.product_id
    WHERE p.deleted_at IS NULL
  `)) {
    variantBySku.set(v.sku, v);
  }

  function validateEpcAndSku(epcRaw, skuRaw, deptRaw, sheetLabel, rowNum) {
    const epc = cellScalar(epcRaw);
    const sku = cellScalar(skuRaw);
    const normDept = DEPT_MAP[cellScalar(deptRaw).toLowerCase()] || '';

    const tagRow = epcMap.get(epc);
    if (!tagRow) {
      throw new Error(`${sheetLabel} row ${rowNum}: RFID_EPC "${epc}" does not exist in Phase A EPC_Inventory.`);
    }
    const varRow = variantBySku.get(sku);
    if (!varRow) {
      throw new Error(`${sheetLabel} row ${rowNum}: SKU "${sku}" does not exist in Phase A Variant_Master.`);
    }
    if (tagRow.product_id !== varRow.product_id) {
      throw new Error(`${sheetLabel} row ${rowNum}: Product mismatch between EPC "${epc}" and SKU "${sku}".`);
    }
    if (tagRow.sku && tagRow.sku !== sku) {
      throw new Error(`${sheetLabel} row ${rowNum}: EPC "${epc}" is bound to SKU "${tagRow.sku}", not "${sku}".`);
    }
    if (normDept && varRow.department && normDept !== varRow.department) {
      throw new Error(`${sheetLabel} row ${rowNum}: Department mismatch "${normDept}" vs "${varRow.department}" for SKU "${sku}".`);
    }
    return { tagRow, varRow, department: varRow.department || normDept };
  }

  // Validate all data rows up front before mutating DB
  const validatedPos = posSalesRows.map((row) => {
    const { tagRow, varRow, department } = validateEpcAndSku(row.RFID_EPC, row.SKU, row.Department, 'POS_Sales', row._rowNum);
    const purchasedAt = toIsoTimestamp(row.Transaction_Timestamp);
    if (!purchasedAt) throw new Error(`POS_Sales row ${row._rowNum}: invalid Transaction_Timestamp`);
    const txRef = cellScalar(row.POS_Transaction_ID);
    const statusRaw = cellScalar(row.Transaction_Status) || 'Completed';
    const isReturn = statusRaw.toLowerCase() === 'returned';
    const absQty = Math.max(1, Math.round(Number(cellScalar(row.Quantity) || 1)));
    const unitPrice = Number(cellScalar(row.Unit_Selling_Price_INR) || varRow.selling_price_inr || 0);
    return {
      txRef,
      purchasedAt,
      tagRow,
      varRow,
      department,
      quantity: isReturn ? -absQty : absQty,
      amount: Number(((isReturn ? -absQty : absQty) * unitPrice).toFixed(2)),
      paymentMethod: cellScalar(row.Payment_Method).toLowerCase() || 'card',
      transactionStatus: isReturn ? 'Returned' : 'Completed',
      sourceLabel: cellScalar(row.Source) || 'SIMULATED_POS',
    };
  });

  const validatedReaderEvents = readerEventRows.map((row) => {
    const { tagRow, varRow, department } = validateEpcAndSku(row.RFID_EPC, row.SKU, row.Department, 'Reader_Events', row._rowNum);
    const ts = toIsoTimestamp(row.Event_Timestamp);
    if (!ts) throw new Error(`Reader_Events row ${row._rowNum}: invalid Event_Timestamp`);
    const rawZone = cellScalar(row.Zone);
    let zone = z05;
    if (rawZone === 'Sales Floor') {
      zone = zoneByCode.get(DEPT_SALES_ZONE_CODE[department]) || z05;
    } else if (rawZone === 'Fitting Room Zone') {
      zone = department === 'men' ? z03 : z04;
    } else if (rawZone === 'Smart Mirror Zone') {
      zone = z10;
    } else if (rawZone === 'Backroom') {
      zone = z11;
    }
    const evType = mapReaderEventType(row.Event_Type);
    return {
      eventUid: cellScalar(row.Reader_Event_ID),
      eventTimestamp: ts,
      deviceName: cellScalar(row.Device_Name) || 'Skanixa ZX-O (SIMULATED)',
      readerCode: cellScalar(row.Reader_ID),
      antennaPort: parseAntennaPort(row.Antenna_ID),
      tagRow,
      varRow,
      department,
      zone,
      rawZone,
      rawEventType: cellScalar(row.Event_Type) || 'TAG_SEEN',
      eventType: evType.eventType,
      status: evType.status,
      rssi: row.RSSI_dBm_SIMULATED !== '' && row.RSSI_dBm_SIMULATED !== null ? Number(cellScalar(row.RSSI_dBm_SIMULATED)) : null,
      readCount: Math.max(1, Math.round(Number(cellScalar(row.Read_Count) || 1))),
      simulationBatchId: cellScalar(row.Simulation_Batch_ID),
    };
  });

  const validatedMirrorSessions = mirrorSessionRows.map((row) => {
    const { tagRow, varRow, department } = validateEpcAndSku(row.RFID_EPC, row.SKU, row.Department, 'Mirror_Sessions', row._rowNum);
    const sessionStart = toIsoTimestamp(row.Session_Start);
    const sessionEnd = toIsoTimestamp(row.Session_End);
    if (!sessionStart || !sessionEnd) throw new Error(`Mirror_Sessions row ${row._rowNum}: invalid Session_Start/End`);
    return {
      mirrorSessionUid: cellScalar(row.Mirror_Session_ID),
      sessionStart,
      sessionEnd,
      durationSec: Math.max(0, Number(cellScalar(row.Duration_Seconds) || 0)),
      tagRow,
      varRow,
      department,
      mirrorCode: cellScalar(row.Mirror_ID),
      zone: z10,
      zoneLabel: cellScalar(row.Zone),
      primaryInteraction: cellScalar(row.Primary_Interaction),
      mirrorOutcome: cellScalar(row.Outcome),
      customerRef: cellScalar(row.Customer_ID),
    };
  });

  const validatedMirrorEvents = mirrorEventRows.map((row) => {
    const { tagRow, varRow } = validateEpcAndSku(row.RFID_EPC, row.SKU, '', 'Mirror_Events', row._rowNum);
    const ts = toIsoTimestamp(row.Event_Timestamp);
    if (!ts) throw new Error(`Mirror_Events row ${row._rowNum}: invalid Event_Timestamp`);
    return {
      mirrorEventUid: cellScalar(row.Mirror_Event_ID),
      mirrorSessionUid: cellScalar(row.Mirror_Session_ID),
      eventTimestamp: ts,
      mirrorCode: cellScalar(row.Mirror_ID),
      tagRow,
      varRow,
      eventType: cellScalar(row.Event_Type),
      eventResult: cellScalar(row.Event_Result),
    };
  });

  const validatedDailySummaries = dailySummaryRows.map((row) => {
    const summaryDate = toDateOnly(row.Date);
    if (!summaryDate) throw new Error(`Daily_Summary row ${row._rowNum}: invalid Date`);
    return {
      summaryDate,
      readerEventCount: Math.max(0, Math.round(Number(cellScalar(row.Reader_Event_Count) || 0))),
      mirrorSessionCount: Math.max(0, Math.round(Number(cellScalar(row.Mirror_Session_Count) || 0))),
      posTransactionCount: Math.max(0, Math.round(Number(cellScalar(row.POS_Transaction_Count) || 0))),
      dataStatus: cellScalar(row.Data_Status) || 'SYNTHETIC',
    };
  });

  const rules = await getSessionizationRulesAsync(db);
  const fileStat = fs.statSync(filePath);
  const batchCode = `PHASE-B-HIST-${Date.now().toString(36).toUpperCase()}`;

  const result = await adb.transaction(async (tx) => {
    // 1. Create audit batch record
    const batchRow = await tx.get(`
      INSERT INTO dataset_imports (
        batch_code, dataset_key, worksheet_name, file_name, file_format, file_size_bytes,
        import_mode, status, total_rows, inserted_rows, updated_rows, rejected_rows,
        imported_by, imported_by_email
      ) VALUES (?, 'phase_b_historical_bundle', '7-sheets', ?, 'xlsx', ?, 'upsert', 'committed', ?, 0, 0, 0, ?, ?)
      RETURNING id
    `, [
      batchCode,
      path.basename(filePath),
      fileStat.size,
      validatedReaderEvents.length + validatedMirrorSessions.length + validatedMirrorEvents.length + validatedPos.length + validatedDailySummaries.length + deviceConfigRows.length + simulationConfigRows.length,
      importedBy,
      importedByEmail
    ]);
    const importBatchId = Number(batchRow.id);

    // 2. Ensure historical simulation run record (protected from reset)
    await tx.run(`
      INSERT INTO simulation_runs (
        run_code, is_baseline, status, scenario, seed, speed,
        signal_loss_threshold_sec, return_threshold_sec,
        events_generated, events_processed, progress_pct, config_json,
        started_at, stopped_at, data_source
      ) VALUES (
        'SIM-HIST-MASTER-30D', 0, 'completed', 'normal_retail', 20261207, 1.0,
        ?, ?, ?, ?, 100.0, ?, '2026-11-08T00:00:00.000Z', '2026-12-07T23:59:59.000Z', 'imported'
      )
      ON CONFLICT(run_code) DO UPDATE SET
        events_generated = excluded.events_generated,
        events_processed = excluded.events_processed,
        config_json = excluded.config_json,
        data_source = 'imported'
    `, [
      rules.signalLossThresholdSec,
      rules.returnRuleThresholdSec,
      validatedReaderEvents.length,
      validatedReaderEvents.filter((e) => e.status === 'processed').length,
      JSON.stringify({ source: path.basename(filePath), windowDays: 30, ending: '2026-12-07' })
    ]);
    const histRunId = (await tx.get(`SELECT id FROM simulation_runs WHERE run_code = 'SIM-HIST-MASTER-30D'`)).id;

    // 3. Configure Devices from Device_Config (ZXO-01..03, Mirror-01..02) in rfid_readers & reader_zone_assignments
    const upsertReaderSql = `
      INSERT INTO rfid_readers (
        reader_code, name, model, store_id, store_zone_id,
        integration_mode, pipeline, is_live_hardware, status,
        last_event_at, config_json, is_active
      ) VALUES (?, ?, ?, ?, ?, 'simulator', 'synthetic', 0, 'simulated', '2026-12-07T20:48:25.000Z', ?, 1)
      ON CONFLICT(reader_code) DO UPDATE SET
        name = excluded.name,
        model = excluded.model,
        store_id = excluded.store_id,
        store_zone_id = excluded.store_zone_id,
        integration_mode = 'simulator',
        pipeline = 'synthetic',
        is_live_hardware = 0,
        status = 'simulated',
        config_json = excluded.config_json,
        deleted_at = NULL,
        is_active = 1,
        updated_at = ${nowUtcExpr}
    `;

    const readerZoneCover = {
      'ZXO-01': [z05, z01, z02, z07, z08, z09, z06],
      'ZXO-02': [z04, z03, z10],
      'ZXO-03': [z11],
      'Mirror-01': [z10, z02, z04],
      'Mirror-02': [z10, z01, z03, z07, z08, z09],
    };

    const insertZoneAssignSql = `
      INSERT INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active)
      VALUES (?, ?, ?, 1)
      ON CONFLICT DO NOTHING
    `;

    const readerIdByCode = new Map();
    const deviceConfigsClean = [];
    for (const row of deviceConfigRows) {
      const code = cellScalar(row.Device_ID);
      const devName = cellScalar(row.Device_Name);
      const assignedZoneLabel = cellScalar(row.Assigned_Zone);
      const logicalInputs = cellScalar(row.Logical_Inputs);
      const integrationNote = cellScalar(row.Integration_Note);
      const dataStatus = cellScalar(row.Data_Status) || 'Synthetic';

      const zonesList = readerZoneCover[code] || [z05];
      const primaryZone = zonesList[0];
      const isMirror = code.startsWith('Mirror');
      const model = isMirror ? 'RFID Smart Mirror (SIMULATED)' : 'Skanixa ZX-O (SIMULATED)';
      const friendlyName = `${devName} — ${assignedZoneLabel} (${code})`;

      await tx.run(upsertReaderSql, [
        code,
        friendlyName,
        model,
        store.id,
        primaryZone.id,
        JSON.stringify({
          deviceId: code,
          deviceName: devName,
          assignedZoneLabel,
          logicalInputs,
          integrationNote,
          dataStatus,
          simulated: true,
        })
      ]);
      const readerRow = await tx.get(`SELECT id FROM rfid_readers WHERE reader_code = ?`, [code]);
      readerIdByCode.set(code, readerRow.id);

      await tx.run(`DELETE FROM reader_zone_assignments WHERE reader_id = ?`, [readerRow.id]);
      for (let idx = 0; idx < zonesList.length; idx += 1) {
        await tx.run(insertZoneAssignSql, [readerRow.id, zonesList[idx].id, idx + 1]);
      }

      deviceConfigsClean.push({
        deviceId: code,
        deviceName: devName,
        assignedZone: assignedZoneLabel,
        logicalInputs,
        integrationNote,
        dataStatus,
      });
    }

    // Store Device_Config + Simulation_Config + Smart Mirror config in system_settings
    const simConfigClean = simulationConfigRows.map((r) => ({
      setting: cellScalar(r.Setting),
      value: cellScalar(r.Configured_Value),
      notes: cellScalar(r.Notes),
    }));

    const upsertSettingSql = `
      INSERT INTO system_settings (setting_key, setting_value, value_type, category, description)
      VALUES (?, ?, ?, 'rfid', ?)
      ON CONFLICT(setting_key) DO UPDATE SET
        setting_value = excluded.setting_value,
        updated_at = ${nowUtcExpr}
    `;

    await tx.run(upsertSettingSql, ['phase_b_device_config', JSON.stringify(deviceConfigsClean), 'json', 'Simulated Skanixa ZX-O & Smart Mirror configuration from Phase B']);
    await tx.run(upsertSettingSql, ['phase_b_simulation_config', JSON.stringify(simConfigClean), 'json', 'Historical + Live Simulation configuration from Phase B']);

    // Update Smart Mirror config to point to Store 1 Z10 and Mirror-01 while preserving flags
    const existingSmRaw = (await tx.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'smart_mirror_config'`))?.setting_value;
    let existingSm = {};
    try { existingSm = existingSmRaw ? JSON.parse(existingSmRaw) : {}; } catch { existingSm = {}; }
    const nextSmCfg = {
      ...existingSm,
      deviceId: 'Mirror-01 / Mirror-02',
      deviceName: 'RFID Smart Mirror (SIMULATED)',
      assignedFittingRoomZoneId: z10.id,
      rfidReaderCode: 'Mirror-01',
      displayEnabled: existingSm.displayEnabled ?? true,
      productInfoIntegration: existingSm.productInfoIntegration ?? true,
      inventoryIntegration: existingSm.inventoryIntegration ?? true,
      posIntegration: existingSm.posIntegration ?? true,
      outfitSharingEnabled: existingSm.outfitSharingEnabled ?? true,
      sizeRequestEnabled: existingSm.sizeRequestEnabled ?? true,
      colorRequestEnabled: existingSm.colorRequestEnabled ?? true,
    };
    await tx.run(upsertSettingSql, ['smart_mirror_config', JSON.stringify(nextSmCfg), 'json', 'RFID Smart Mirror fitting-room configuration']);

    // 4. Import POS_Sales (617 rows) into pos_transactions (idempotent upsert on transaction_ref)
    const upsertPosSql = `
      INSERT INTO pos_transactions (
        transaction_ref, store_id, product_id, variant_id, sku, rfid_tag_id,
        quantity, amount, currency, payment_method, transaction_status, source_label,
        purchased_at, is_simulated, pipeline, simulation_run_id, is_baseline,
        data_source, data_source_label, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, 1, 'synthetic', ?, 0, 'imported', 'SIMULATED_SYNTHETIC', ?)
      ON CONFLICT(transaction_ref) DO UPDATE SET
        product_id = excluded.product_id,
        variant_id = excluded.variant_id,
        sku = excluded.sku,
        rfid_tag_id = excluded.rfid_tag_id,
        quantity = excluded.quantity,
        amount = excluded.amount,
        payment_method = excluded.payment_method,
        transaction_status = excluded.transaction_status,
        source_label = excluded.source_label,
        purchased_at = excluded.purchased_at,
        simulation_run_id = excluded.simulation_run_id,
        data_source = 'imported',
        data_source_label = 'SIMULATED_SYNTHETIC',
        import_batch_id = excluded.import_batch_id
    `;

    let posInserted = 0;
    let posUpdated = 0;
    const existingPosRefs = new Set((await tx.all(`SELECT transaction_ref FROM pos_transactions WHERE data_source = 'imported'`)).map((r) => r.transaction_ref));
    for (const p of validatedPos) {
      if (existingPosRefs.has(p.txRef)) posUpdated += 1;
      else posInserted += 1;
      await tx.run(upsertPosSql, [
        p.txRef,
        store.id,
        p.tagRow.product_id,
        p.varRow.id,
        p.varRow.sku,
        p.tagRow.id,
        p.quantity,
        p.amount,
        p.paymentMethod,
        p.transactionStatus,
        p.sourceLabel,
        p.purchasedAt,
        histRunId,
        importBatchId
      ]);
    }

    // Reload imported POS rows indexed by rfid_tag_id for evidence-based session matching
    const posByTagId = new Map();
    for (const pr of await tx.all(`
      SELECT id, transaction_ref, rfid_tag_id, quantity, transaction_status, purchased_at
      FROM pos_transactions
      WHERE data_source = 'imported'
      ORDER BY purchased_at ASC
    `)) {
      if (!posByTagId.has(pr.rfid_tag_id)) posByTagId.set(pr.rfid_tag_id, []);
      posByTagId.get(pr.rfid_tag_id).push({ ...pr, ms: Date.parse(pr.purchased_at), used: false });
    }

    const matchPosForWindow = (tagId, startMs, endMs) => {
      const list = posByTagId.get(tagId);
      if (!list) return null;
      const winStart = startMs - 5 * 60 * 1000;
      const winEnd = endMs + 12 * 60 * 60 * 1000;
      const completed = list.find((p) => !p.used && p.quantity > 0 && p.ms >= winStart && p.ms <= winEnd);
      if (completed) {
        completed.used = true;
        return completed;
      }
      const returned = list.find((p) => !p.used && p.quantity < 0 && p.ms >= winStart && p.ms <= winEnd);
      if (returned) {
        returned.used = true;
        return returned;
      }
      return null;
    };

    // 5. Import Reader_Events (6,319 rows) into rfid_events (preserving timestamps & marking TAG_REPEATED as duplicate)
    const existingEventUids = new Set((await tx.all(`SELECT event_uid FROM rfid_events WHERE event_uid IS NOT NULL`)).map((r) => r.event_uid));
    const insertReaderEventSql = `
      INSERT INTO rfid_events (
        event_uid, tag_epc, rfid_tag_id, product_id, variant_id, sku,
        store_id, store_zone_id, rfid_reader_id, reader_code, device_name,
        rssi, antenna_port, event_timestamp, source_type, status,
        is_simulated, event_type, raw_event_type, read_count, simulation_batch_id,
        pipeline, simulation_run_id, is_baseline, data_source_label, data_source, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'simulator', ?, 1, ?, ?, ?, ?, 'synthetic', ?, 0, 'SIMULATED_SYNTHETIC', 'imported', ?)
    `;

    let readerEventsInserted = 0;
    let readerEventsSkipped = 0;
    for (const ev of validatedReaderEvents) {
      if (existingEventUids.has(ev.eventUid)) {
        readerEventsSkipped += 1;
        continue;
      }
      const readerId = readerIdByCode.get(ev.readerCode) || null;
      await tx.run(insertReaderEventSql, [
        ev.eventUid,
        ev.tagRow.epc,
        ev.tagRow.id,
        ev.tagRow.product_id,
        ev.varRow.id,
        ev.varRow.sku,
        store.id,
        ev.zone.id,
        readerId,
        ev.readerCode,
        ev.deviceName,
        ev.rssi,
        ev.antennaPort,
        ev.eventTimestamp,
        ev.status,
        ev.eventType,
        ev.rawEventType,
        ev.readCount,
        ev.simulationBatchId,
        histRunId,
        importBatchId
      ]);
      readerEventsInserted += 1;
      existingEventUids.add(ev.eventUid);
    }

    // 6. Import Mirror_Sessions (1,566 rows) + linked Smart Mirror interaction_sessions
    const existingMirrorSessByUid = new Map(
      (await tx.all(`SELECT id, mirror_session_uid, interaction_session_id FROM mirror_sessions`)).map((r) => [r.mirror_session_uid, r])
    );

    const insertMirrorSessSql = `
      INSERT INTO mirror_sessions (
        mirror_session_uid, session_start, session_end, duration_sec,
        rfid_tag_id, tag_epc, product_id, variant_id, sku, department,
        mirror_reader_id, mirror_code, store_id, store_zone_id, zone_label,
        primary_interaction, mirror_outcome, customer_ref, interaction_session_id,
        is_simulated, data_source, data_source_label, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'imported', 'SIMULATED_SYNTHETIC', ?)
      RETURNING id
    `;

    const insertInteractionSessSql = `
      INSERT INTO interaction_sessions (
        session_code, rfid_tag_id, product_id, variant_id, sku,
        store_id, store_zone_id, rfid_reader_id, previous_zone_id,
        first_detected_at, last_detected_at, duration_sec, detection_count, avg_rssi,
        classification, status, is_simulated, rule_version,
        outcome, outcome_reason, pos_transaction_id, is_qualified,
        pipeline, simulation_run_id, is_baseline, last_successful_detection_at,
        data_source, data_source_label
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, 'closed', 1, ?, ?, ?, ?, 1, 'synthetic', ?, 0, ?, 'imported', 'SIMULATED_SYNTHETIC')
      RETURNING id
    `;

    const mirrorChildCounts = new Map();
    for (const me of validatedMirrorEvents) {
      mirrorChildCounts.set(me.mirrorSessionUid, (mirrorChildCounts.get(me.mirrorSessionUid) || 0) + 1);
    }

    const mirrorWindowByTag = new Map();
    let mirrorSessionsInserted = 0;
    let mirrorSessionsSkipped = 0;
    let interactionSessionsFromMirror = 0;

    for (const ms of validatedMirrorSessions) {
      const startMs = Date.parse(ms.sessionStart);
      const endMs = Date.parse(ms.sessionEnd);
      if (!mirrorWindowByTag.has(ms.tagRow.id)) mirrorWindowByTag.set(ms.tagRow.id, []);
      mirrorWindowByTag.get(ms.tagRow.id).push([startMs - 120000, endMs + 120000]);

      if (existingMirrorSessByUid.has(ms.mirrorSessionUid)) {
        mirrorSessionsSkipped += 1;
        continue;
      }

      const mirrorReaderId = readerIdByCode.get(ms.mirrorCode) || null;
      const matchedPos = matchPosForWindow(ms.tagRow.id, startMs, endMs);
      let outcome = 'TRIED';
      let outcomeReason = `Smart Mirror interaction (${ms.mirrorOutcome || ms.primaryInteraction})`;
      let posId = null;
      if (matchedPos) {
        posId = matchedPos.id;
        if (matchedPos.quantity > 0) {
          outcome = 'SOLD';
          outcomeReason = `POS sale confirmation (${matchedPos.transaction_ref})`;
        } else {
          outcome = 'RETURNED';
          outcomeReason = `POS return record (${matchedPos.transaction_ref})`;
        }
      }

      const detCount = Math.max(1, mirrorChildCounts.get(ms.mirrorSessionUid) || 1);
      const cls = classifyDuration(ms.durationSec, rules);
      const sessCode = `PHB-MS-${ms.mirrorSessionUid}`;
      const isessRow = await tx.get(insertInteractionSessSql, [
        sessCode,
        ms.tagRow.id,
        ms.tagRow.product_id,
        ms.varRow.id,
        ms.varRow.sku,
        store.id,
        ms.zone.id,
        mirrorReaderId,
        ms.sessionStart,
        ms.sessionEnd,
        ms.durationSec,
        detCount,
        cls,
        'phase_b_mirror_v1',
        outcome,
        outcomeReason,
        posId,
        histRunId,
        ms.sessionEnd
      ]);
      const interactionSessionId = Number(isessRow.id);
      interactionSessionsFromMirror += 1;

      const msRow = await tx.get(insertMirrorSessSql, [
        ms.mirrorSessionUid,
        ms.sessionStart,
        ms.sessionEnd,
        ms.durationSec,
        ms.tagRow.id,
        ms.tagRow.epc,
        ms.tagRow.product_id,
        ms.varRow.id,
        ms.varRow.sku,
        ms.department,
        mirrorReaderId,
        ms.mirrorCode,
        store.id,
        ms.zone.id,
        ms.zoneLabel,
        ms.primaryInteraction,
        ms.mirrorOutcome,
        ms.customerRef,
        interactionSessionId,
        importBatchId
      ]);
      existingMirrorSessByUid.set(ms.mirrorSessionUid, {
        id: Number(msRow.id),
        mirror_session_uid: ms.mirrorSessionUid,
        interaction_session_id: interactionSessionId,
      });
      mirrorSessionsInserted += 1;
    }

    // 7. Import Mirror_Events (5,432 rows)
    const existingMirrorEventUids = new Set((await tx.all(`SELECT mirror_event_uid FROM mirror_events`)).map((r) => r.mirror_event_uid));
    const insertMirrorEventSql = `
      INSERT INTO mirror_events (
        mirror_event_uid, mirror_session_id, mirror_session_uid, event_timestamp,
        mirror_reader_id, mirror_code, rfid_tag_id, tag_epc, product_id, variant_id, sku,
        event_type, event_result, store_id, is_simulated, data_source, data_source_label, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'imported', 'SIMULATED_SYNTHETIC', ?)
    `;

    let mirrorEventsInserted = 0;
    let mirrorEventsSkipped = 0;
    for (const me of validatedMirrorEvents) {
      if (existingMirrorEventUids.has(me.mirrorEventUid)) {
        mirrorEventsSkipped += 1;
        continue;
      }
      const sessRef = existingMirrorSessByUid.get(me.mirrorSessionUid);
      const mirrorReaderId = readerIdByCode.get(me.mirrorCode) || null;
      await tx.run(insertMirrorEventSql, [
        me.mirrorEventUid,
        sessRef ? sessRef.id : null,
        me.mirrorSessionUid,
        me.eventTimestamp,
        mirrorReaderId,
        me.mirrorCode,
        me.tagRow.id,
        me.tagRow.epc,
        me.tagRow.product_id,
        me.varRow.id,
        me.varRow.sku,
        me.eventType,
        me.eventResult,
        store.id,
        importBatchId
      ]);
      mirrorEventsInserted += 1;
      existingMirrorEventUids.add(me.mirrorEventUid);
    }

    // 8. Sessionize non-duplicate Reader_Events into interaction_sessions cleanly (only once if not already built)
    const existingReaderSessionsRow = await tx.get(`
      SELECT COUNT(*) AS cnt FROM interaction_sessions
      WHERE simulation_run_id = ? AND data_source = 'imported' AND rule_version = 'phase_b_reader_v1'
    `, [histRunId]);
    const existingReaderSessions = Number(existingReaderSessionsRow?.cnt || 0);

    let interactionSessionsFromReaders = 0;
    if (existingReaderSessions === 0) {
      const processedEvents = validatedReaderEvents
        .filter((e) => e.status === 'processed')
        .sort((a, b) => a.eventTimestamp.localeCompare(b.eventTimestamp) || a.eventUid.localeCompare(b.eventUid));

      const eventsByTag = new Map();
      for (const ev of processedEvents) {
        // Skip Smart Mirror zone reads already represented by a Mirror_Session in that window
        if (ev.zone.id === z10.id) {
          const evMs = Date.parse(ev.eventTimestamp);
          const wins = mirrorWindowByTag.get(ev.tagRow.id) || [];
          if (wins.some(([w0, w1]) => evMs >= w0 && evMs <= w1)) {
            continue;
          }
        }
        if (!eventsByTag.has(ev.tagRow.id)) eventsByTag.set(ev.tagRow.id, []);
        eventsByTag.get(ev.tagRow.id).push(ev);
      }

      const insertReaderSessSql = `
        INSERT INTO interaction_sessions (
          session_code, rfid_tag_id, product_id, variant_id, sku,
          store_id, store_zone_id, rfid_reader_id, previous_zone_id,
          first_detected_at, last_detected_at, duration_sec, detection_count, avg_rssi,
          classification, status, is_simulated, rule_version,
          outcome, outcome_reason, pos_transaction_id, is_qualified,
          pipeline, simulation_run_id, is_baseline, last_successful_detection_at,
          data_source, data_source_label
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'closed', 1, 'phase_b_reader_v1', ?, ?, ?, ?, 'synthetic', ?, 0, ?, 'imported', 'SIMULATED_SYNTHETIC')
      `;

      let readerSessSeq = 0;

      for (const [tagId, list] of eventsByTag.entries()) {
        const grouped = [];
        for (const ev of list) {
          const evMs = Date.parse(ev.eventTimestamp);
          const cur = grouped[grouped.length - 1];
          if (
            cur &&
            cur.zone.id === ev.zone.id &&
            (evMs - cur.lastMs) / 1000 <= rules.inactivityTimeoutSec
          ) {
            cur.lastMs = evMs;
            cur.lastTs = ev.eventTimestamp;
            cur.count += 1;
            if (ev.rssi !== null) {
              cur.rssiSum += ev.rssi;
              cur.rssiN += 1;
            }
          } else {
            grouped.push({
              ev,
              zone: ev.zone,
              firstMs: evMs,
              lastMs: evMs,
              firstTs: ev.eventTimestamp,
              lastTs: ev.eventTimestamp,
              count: 1,
              rssiSum: ev.rssi !== null ? ev.rssi : 0,
              rssiN: ev.rssi !== null ? 1 : 0,
            });
          }
        }

        let prevSessionZone = null;
        let prevSessionLastMs = null;
        for (const g of grouped) {
          const durSec = Math.max(0, Number(((g.lastMs - g.firstMs) / 1000).toFixed(2)));
          const avgRssi = g.rssiN > 0 ? Number((g.rssiSum / g.rssiN).toFixed(2)) : null;
          const cls = classifyDuration(durSec, rules);
          const isQualified = (g.count >= 2 || durSec >= rules.minQualifiedDurationSec || g.zone.zone_type === 'fitting_room' || g.zone.zone_type === 'display') ? 1 : 0;

          const matchedPos = matchPosForWindow(tagId, g.firstMs, g.lastMs);
          let outcome = 'UNCLASSIFIED';
          let outcomeReason = `Zone presence in ${g.zone.name} without fitting-room or POS confirmation`;
          let posId = null;

          if (matchedPos) {
            posId = matchedPos.id;
            if (matchedPos.quantity > 0) {
              outcome = 'SOLD';
              outcomeReason = `POS sale confirmation (${matchedPos.transaction_ref})`;
            } else {
              outcome = 'RETURNED';
              outcomeReason = `POS return record (${matchedPos.transaction_ref})`;
            }
          } else if (
            ['display', 'promotional', 'aisle'].includes(g.zone.zone_type) &&
            prevSessionZone &&
            ['fitting_room', 'checkout'].includes(prevSessionZone.zone_type) &&
            prevSessionLastMs !== null &&
            (g.firstMs - prevSessionLastMs) / 1000 <= Math.max(rules.returnRuleThresholdSec * 4, 1800)
          ) {
            outcome = 'RETURNED';
            outcomeReason = `Returned from ${prevSessionZone.name} to ${g.zone.name}`;
          } else if (g.zone.zone_type === 'fitting_room') {
            outcome = 'TRIED';
            outcomeReason = `Detected in fitting room zone (${g.zone.name})`;
          }

          const previousZoneId =
            prevSessionZone &&
            prevSessionZone.id !== g.zone.id &&
            prevSessionLastMs !== null &&
            (g.firstMs - prevSessionLastMs) / 1000 <= rules.zoneTransitionWindowSec
              ? prevSessionZone.id
              : null;

          readerSessSeq += 1;
          await tx.run(insertReaderSessSql, [
            `PHB-RE-${tagId}-${readerSessSeq}`,
            tagId,
            g.ev.tagRow.product_id,
            g.ev.varRow.id,
            g.ev.varRow.sku,
            store.id,
            g.zone.id,
            readerIdByCode.get(g.ev.readerCode) || null,
            previousZoneId,
            g.firstTs,
            g.lastTs,
            durSec,
            g.count,
            avgRssi,
            cls,
            outcome,
            outcomeReason,
            posId,
            isQualified,
            histRunId,
            g.lastTs
          ]);
          interactionSessionsFromReaders += 1;
          prevSessionZone = g.zone;
          prevSessionLastMs = g.lastMs;
        }
      }
    }

    // 9. Import Daily_Summary (30 rows)
    const upsertDailySql = `
      INSERT INTO historical_daily_summaries (
        summary_date, store_id, reader_event_count, mirror_session_count, pos_transaction_count,
        is_simulated, data_source, data_status, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, 1, 'imported', ?, ?)
      ON CONFLICT(summary_date) DO UPDATE SET
        reader_event_count = excluded.reader_event_count,
        mirror_session_count = excluded.mirror_session_count,
        pos_transaction_count = excluded.pos_transaction_count,
        data_status = excluded.data_status,
        import_batch_id = excluded.import_batch_id,
        updated_at = ${nowUtcExpr}
    `;

    const existingDates = new Set((await tx.all(`SELECT summary_date FROM historical_daily_summaries`)).map((r) => r.summary_date));
    let dailyInserted = 0;
    let dailyUpdated = 0;
    for (const d of validatedDailySummaries) {
      if (existingDates.has(d.summaryDate)) dailyUpdated += 1;
      else dailyInserted += 1;
      await tx.run(upsertDailySql, [d.summaryDate, store.id, d.readerEventCount, d.mirrorSessionCount, d.posTransactionCount, d.dataStatus, importBatchId]);
    }

    // 10. Refresh reader counters
    await tx.exec(`
      UPDATE rfid_readers
      SET total_events = (SELECT COUNT(*) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id),
          last_event_at = COALESCE((SELECT MAX(event_timestamp) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id), last_event_at)
      WHERE deleted_at IS NULL;
    `);

    const totalInserted = posInserted + readerEventsInserted + mirrorSessionsInserted + mirrorEventsInserted + dailyInserted;
    const totalUpdated = posUpdated + dailyUpdated;
    await tx.run(`UPDATE dataset_imports SET inserted_rows = ?, updated_rows = ? WHERE id = ?`, [totalInserted, totalUpdated, importBatchId]);

    await tx.run(`
      INSERT INTO audit_logs (actor_user_id, actor_email, action, resource_type, resource_id, metadata_json)
      VALUES (?, ?, 'phase_b.historical_import', 'dataset_import', ?, ?)
    `, [
      importedBy,
      importedByEmail,
      batchCode,
      JSON.stringify({
        fileName: path.basename(filePath),
        readerEventsInserted,
        readerEventsSkipped,
        mirrorSessionsInserted,
        mirrorSessionsSkipped,
        mirrorEventsInserted,
        mirrorEventsSkipped,
        posInserted,
        posUpdated,
        dailyInserted,
        dailyUpdated,
        interactionSessionsFromMirror,
        interactionSessionsFromReaders,
      })
    ]);

    return {
      batchCode,
      store: store.name,
      deviceConfigsConfigured: deviceConfigsClean.length,
      simulationConfigsSaved: simConfigClean.length,
      readerEvents: { total: validatedReaderEvents.length, inserted: readerEventsInserted, skipped: readerEventsSkipped },
      mirrorSessions: { total: validatedMirrorSessions.length, inserted: mirrorSessionsInserted, skipped: mirrorSessionsSkipped },
      mirrorEvents: { total: validatedMirrorEvents.length, inserted: mirrorEventsInserted, skipped: mirrorEventsSkipped },
      posSales: { total: validatedPos.length, inserted: posInserted, updated: posUpdated },
      dailySummary: { total: validatedDailySummaries.length, inserted: dailyInserted, updated: dailyUpdated },
      interactionSessionsCreated: {
        fromMirror: interactionSessionsFromMirror,
        fromReaders: interactionSessionsFromReaders,
      },
    };
  });

  return result;
}
