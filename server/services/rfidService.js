import crypto from 'node:crypto';
import { ensureAsyncDb } from '../db/connection.js';
import { getSessionizationRulesAsync, processEventIntoSessionAsync } from './sessionizationService.js';
import { createNotificationAsync, getNotificationSettingsAsync } from './notificationService.js';

export function createRfidService(db, { wsService = null, logger = null } = {}) {
  const adb = ensureAsyncDb(db);

  async function getReaderThresholds() {
    const rows = await adb.all(`
      SELECT setting_key, setting_value
      FROM system_settings
      WHERE setting_key IN ('reader_warning_threshold_sec', 'reader_offline_threshold_sec', 'signal_loss_threshold_sec', 'duplicate_window_sec')
    `);
    const map = Object.fromEntries(rows.map((r) => [r.setting_key, Number(r.setting_value)]));
    return {
      warningSec: Number.isFinite(map.reader_warning_threshold_sec) ? map.reader_warning_threshold_sec : 120,
      offlineSec: Number.isFinite(map.reader_offline_threshold_sec) ? map.reader_offline_threshold_sec : 300,
      signalLossSec: Number.isFinite(map.signal_loss_threshold_sec) ? map.signal_loss_threshold_sec : 90,
      duplicateWindowSec: Number.isFinite(map.duplicate_window_sec) ? map.duplicate_window_sec : 5,
    };
  }

  function normalizeTimestamp(ts) {
    if (!ts) return new Date().toISOString();
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  async function resolveReaderZone(reader, payload) {
    if (!reader) return null;
    const requestedZoneId = payload?.storeZoneId ? Number(payload.storeZoneId) : null;
    const requestedZoneCode = payload?.zoneCode ? String(payload.zoneCode).trim() : '';

    if (requestedZoneId) {
      const assigned = await adb.get(
        `
        SELECT store_zone_id FROM reader_zone_assignments
        WHERE reader_id = ? AND store_zone_id = ? AND is_active = 1
      `,
        [reader.id, requestedZoneId]
      );
      if (assigned) return assigned.store_zone_id;
      const directZone = await adb.get(`SELECT id FROM store_zones WHERE id = ? AND store_id = ? AND deleted_at IS NULL`, [
        requestedZoneId,
        reader.store_id,
      ]);
      if (directZone) return directZone.id;
    }

    if (requestedZoneCode) {
      const zoneByCode = await adb.get(
        `
        SELECT z.id
        FROM store_zones z
        JOIN reader_zone_assignments rza ON rza.store_zone_id = z.id
        WHERE rza.reader_id = ? AND rza.is_active = 1 AND z.code = ? AND z.deleted_at IS NULL
        LIMIT 1
      `,
        [reader.id, requestedZoneCode]
      );
      if (zoneByCode) return zoneByCode.id;

      const storeZoneByCode = await adb.get(
        `
        SELECT id FROM store_zones WHERE store_id = ? AND code = ? AND deleted_at IS NULL LIMIT 1
      `,
        [reader.store_id, requestedZoneCode]
      );
      if (storeZoneByCode) return storeZoneByCode.id;
    }

    if (reader.store_zone_id) return reader.store_zone_id;
    const firstAssigned = await adb.get(
      `
      SELECT store_zone_id FROM reader_zone_assignments
      WHERE reader_id = ? AND is_active = 1
      ORDER BY priority ASC, id ASC LIMIT 1
    `,
      [reader.id]
    );
    return firstAssigned?.store_zone_id ?? null;
  }

  async function ingestEvent(payload, {
    sourceType = 'http',
    isSimulated = false,
    pipeline = null,
    simulationRunId = null,
    isBaseline = false,
    dataSourceLabel = null,
    rulesOverride = null,
  } = {}) {
    const tagEpc = String(payload?.tagEpc || payload?.epc || '').trim().toUpperCase();
    const readerCode = String(payload?.readerCode || payload?.readerId || '').trim();
    const normalizedTs = normalizeTimestamp(payload?.timestamp || payload?.eventTimestamp);

    if (!tagEpc || !readerCode) {
      return { ok: false, status: 'rejected', reason: 'Missing tagEpc or readerCode' };
    }
    if (!normalizedTs) {
      return { ok: false, status: 'rejected', reason: 'Invalid event timestamp' };
    }

    const rssi = payload?.rssi !== undefined && payload?.rssi !== null && payload?.rssi !== ''
      ? Number(payload.rssi)
      : null;
    if (rssi !== null && (!Number.isFinite(rssi) || rssi > 0 || rssi < -130)) {
      return { ok: false, status: 'rejected', reason: 'RSSI out of valid range (-130 to 0 dBm)' };
    }

    const phaseDeg = payload?.phaseDeg !== undefined && payload?.phaseDeg !== null && payload?.phaseDeg !== ''
      ? Number(payload.phaseDeg)
      : null;
    if (phaseDeg !== null && (!Number.isFinite(phaseDeg) || phaseDeg < 0 || phaseDeg > 360)) {
      return { ok: false, status: 'rejected', reason: 'Phase out of valid range (0 to 360 degrees)' };
    }

    const antennaPort = payload?.antennaPort ? Number(payload.antennaPort) : 1;
    const eventUid = payload?.eventId || payload?.eventUid
      ? String(payload.eventId || payload.eventUid).trim()
      : `EVT-${crypto.createHash('sha256').update(`${tagEpc}|${readerCode}|${normalizedTs}|${antennaPort}`).digest('hex').slice(0, 18).toUpperCase()}`;

    const existing = await adb.get('SELECT id, event_uid, status FROM rfid_events WHERE event_uid = ?', [eventUid]);
    if (existing) {
      return { ok: true, deduplicated: true, status: 'duplicate', eventId: existing.id, eventUid };
    }

    const reader = await adb.get(
      `
      SELECT id, reader_code, store_id, store_zone_id, is_active, is_live_hardware, integration_mode, pipeline, status
      FROM rfid_readers
      WHERE reader_code = ? AND deleted_at IS NULL
    `,
      [readerCode]
    );

    const tag = await adb.get(
      `
      SELECT id, epc, product_id, store_id, status
      FROM rfid_tags
      WHERE epc = ?
    `,
      [tagEpc]
    );

    const resolvedIsSimulated = isSimulated || sourceType === 'simulator' || reader?.pipeline === 'synthetic';
    const resolvedPipeline = pipeline || (resolvedIsSimulated ? 'synthetic' : 'physical');
    const resolvedLabel = dataSourceLabel || (resolvedPipeline === 'synthetic' ? 'SIMULATED' : 'PHYSICAL_SKANIXA');
    const eventType = String(payload?.eventType || 'detection');

    // Enforce strict two-pipeline separation
    if (reader && reader.pipeline && reader.pipeline !== resolvedPipeline) {
      return {
        ok: false,
        status: 'rejected',
        reason: `Pipeline mismatch: reader ${readerCode} is assigned to '${reader.pipeline}', cannot ingest '${resolvedPipeline}' event.`,
      };
    }

    let eventStatus = 'processed';
    if (!reader || !reader.is_active || reader.status === 'offline' || reader.status === 'disconnected') {
      eventStatus = !reader || !reader.is_active ? 'unmapped_reader' : 'rejected';
    } else if (!tag || !tag.product_id) {
      eventStatus = 'unmapped_tag';
    }

    const storeId = reader?.store_id ?? tag?.store_id ?? null;
    const storeZoneId = await resolveReaderZone(reader, payload);
    const productId = tag?.product_id ?? null;

    const result = await adb.transaction(async (tx) => {
      const insertSql = `
        INSERT INTO rfid_events (
          event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code,
          store_id, store_zone_id, product_id, rssi, phase_deg, antenna_port,
          event_timestamp, status, event_type, is_simulated, source_type,
          pipeline, simulation_run_id, is_baseline, data_source_label, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ${tx.dialect === 'postgres' ? 'RETURNING id' : ''}
      `;
      const info = await tx.run(insertSql, [
        eventUid,
        tag?.id ?? null,
        tagEpc,
        reader?.id ?? null,
        readerCode,
        storeId,
        storeZoneId,
        productId,
        rssi,
        phaseDeg,
        antennaPort,
        normalizedTs,
        eventStatus,
        eventType,
        resolvedIsSimulated ? 1 : 0,
        sourceType,
        resolvedPipeline,
        simulationRunId ?? null,
        isBaseline ? 1 : 0,
        resolvedLabel,
        JSON.stringify(payload || {}),
      ]);

      const insertedId = Number(info.lastInsertRowid);
      const insertedEvent = await tx.get('SELECT * FROM rfid_events WHERE id = ?', [insertedId]);
      const nowIso = new Date().toISOString();

      if (reader && eventStatus !== 'rejected') {
        await tx.run(
          `
          UPDATE rfid_readers
          SET last_event_at = ?,
              last_heartbeat_at = COALESCE(last_heartbeat_at, ?),
              status = CASE
                WHEN status = 'unknown' AND is_live_hardware = 1 THEN 'online'
                WHEN status = 'unknown' AND is_live_hardware = 0 THEN 'simulated'
                ELSE status
              END,
              total_events = total_events + 1,
              updated_at = ?
          WHERE id = ?
        `,
          [normalizedTs, normalizedTs, nowIso, reader.id]
        );
      }

      if (tag && eventStatus !== 'rejected') {
        await tx.run(
          `
          UPDATE rfid_tags
          SET last_seen_at = ?, updated_at = ?
          WHERE id = ?
        `,
          [normalizedTs, nowIso, tag.id]
        );
      }

      let sessionResult = { action: 'skipped' };
      if (eventStatus === 'processed') {
        sessionResult = await processEventIntoSessionAsync(tx, insertedEvent, rulesOverride);
      }

      const finalEvent = await tx.get(
        `
        SELECT e.*, p.name AS product_name, p.sku AS product_sku, p.department,
               s.name AS store_name, z.name AS zone_name, z.code AS zone_code, r.name AS reader_name
        FROM rfid_events e
        LEFT JOIN products p ON p.id = e.product_id
        LEFT JOIN stores s ON s.id = e.store_id
        LEFT JOIN store_zones z ON z.id = e.store_zone_id
        LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
        WHERE e.id = ?
      `,
        [insertedId]
      );

      return { event: finalEvent, sessionResult };
    });

    if (wsService && result.event) {
      wsService.broadcast('rfid:event', {
        event: result.event,
        sessionResult: result.sessionResult,
      });
    }

    return {
      ok: true,
      status: result.event.status,
      event: result.event,
      sessionResult: result.sessionResult,
    };
  }

  async function ingestBatch(eventsArray, options = {}) {
    const results = [];
    let processed = 0;
    let duplicates = 0;
    let rejected = 0;
    let unmapped = 0;

    for (const item of eventsArray) {
      const res = await ingestEvent(item, options);
      results.push(res);
      if (res.status === 'processed') processed += 1;
      else if (res.status === 'duplicate') duplicates += 1;
      else if (res.status === 'rejected') rejected += 1;
      else unmapped += 1;
    }

    return {
      total: eventsArray.length,
      processed,
      duplicates,
      unmapped,
      rejected,
      results,
    };
  }

  async function parseCsvAndIngest(csvText, options = {}) {
    const lines = String(csvText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      return { ok: false, message: 'CSV must include a header row and at least one event row.' };
    }

    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idxEpc = headers.findIndex((h) => ['tagepc', 'tag_epc', 'epc', 'tag_id'].includes(h));
    const idxReader = headers.findIndex((h) => ['readercode', 'reader_code', 'reader_id'].includes(h));
    const idxTs = headers.findIndex((h) => ['timestamp', 'event_timestamp', 'time'].includes(h));
    const idxRssi = headers.findIndex((h) => ['rssi', 'signal_strength'].includes(h));
    const idxEvId = headers.findIndex((h) => ['eventid', 'event_id', 'event_uid'].includes(h));
    const idxZone = headers.findIndex((h) => ['zonecode', 'zone_code'].includes(h));

    if (idxEpc === -1 || idxReader === -1) {
      return { ok: false, message: 'CSV header must contain tag_epc (or epc) and reader_code (or reader_id).' };
    }

    const batch = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim());
      batch.push({
        eventId: idxEvId >= 0 ? cols[idxEvId] : undefined,
        tagEpc: cols[idxEpc],
        readerCode: cols[idxReader],
        zoneCode: idxZone >= 0 && cols[idxZone] ? cols[idxZone] : undefined,
        timestamp: idxTs >= 0 && cols[idxTs] ? cols[idxTs] : new Date().toISOString(),
        rssi: idxRssi >= 0 && cols[idxRssi] ? Number(cols[idxRssi]) : -55,
      });
    }

    const summary = await ingestBatch(batch, {
      sourceType: 'csv',
      isSimulated: Boolean(options.isSimulated),
      pipeline: options.isSimulated ? 'synthetic' : 'physical',
    });
    return { ok: true, ...summary };
  }

  async function recordHeartbeat({ readerCode, status = 'online', cpuTemp = null, signalNoise = null, firmwareVersion = null, uptimeSec = null, isSimulated = false }) {
    const reader = await adb.get('SELECT id, reader_code, name, is_live_hardware, pipeline FROM rfid_readers WHERE reader_code = ? AND deleted_at IS NULL', [
      readerCode,
    ]);
    if (!reader) return { ok: false, message: 'Unknown reader code' };

    const nowIso = new Date().toISOString();
    const resolvedStatus = reader.is_live_hardware === 0 && status === 'online' ? 'simulated' : status;

    await adb.run(
      `
      INSERT INTO reader_heartbeats (rfid_reader_id, status, cpu_temp, signal_noise, firmware_version, uptime_sec, is_simulated, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
      [reader.id, status === 'simulated' ? 'online' : status, cpuTemp, signalNoise, firmwareVersion, uptimeSec, isSimulated ? 1 : 0, nowIso]
    );

    await adb.run(
      `
      UPDATE rfid_readers
      SET status = ?, last_heartbeat_at = ?, updated_at = ?
      WHERE id = ?
    `,
      [resolvedStatus, nowIso, nowIso, reader.id]
    );

    if (wsService) {
      wsService.broadcast('rfid:reader_status', { readerId: reader.id, readerCode: reader.reader_code, status: resolvedStatus, lastHeartbeatAt: nowIso });
    }

    return { ok: true, readerId: reader.id, status: resolvedStatus, recordedAt: nowIso };
  }

  /**
   * Evaluate missing-read signal loss across recent sessions without claiming exact physical disappearance time.
   */
  async function evaluateSignalLoss({ thresholdSecOverride = null, nowMs = Date.now(), simulationRunId = null } = {}) {
    const rules = await getSessionizationRulesAsync(adb);
    const thresholdSec = thresholdSecOverride ?? rules.signalLossThresholdSec;

    const candidates = await adb.all(`
      SELECT s.id, s.rfid_tag_id, t.epc AS tag_epc, s.product_id, s.store_id, s.store_zone_id,
             s.rfid_reader_id, s.last_detected_at, s.pipeline, s.simulation_run_id, s.is_baseline, s.is_simulated
      FROM interaction_sessions s
      JOIN rfid_tags t ON t.id = s.rfid_tag_id
      WHERE s.signal_loss_confirmed_at IS NULL
        AND s.outcome = 'UNCLASSIFIED'
        AND NOT EXISTS (
          SELECT 1 FROM signal_loss_events sle
          WHERE sle.rfid_tag_id = s.rfid_tag_id
            AND sle.last_successful_detection_at = s.last_detected_at
            AND sle.pipeline = s.pipeline
        )
      ORDER BY s.last_detected_at DESC
      LIMIT 100
    `);

    let created = 0;
    for (const c of candidates) {
      const lastMs = new Date(c.last_detected_at).getTime();
      const missingSec = Math.max(0, (nowMs - lastMs) / 1000);
      if (missingSec < rules.duplicateWindowSec * 2) continue;

      const inferredStartIso = new Date(lastMs + rules.duplicateWindowSec * 1000).toISOString();
      const confirmed = missingSec >= thresholdSec;
      const confirmedIso = confirmed ? new Date(lastMs + thresholdSec * 1000).toISOString() : null;
      const status = confirmed ? 'confirmed' : 'inferred';

      await adb.run(
        `
        INSERT INTO signal_loss_events (
          rfid_tag_id, tag_epc, product_id, store_id, store_zone_id, rfid_reader_id,
          last_successful_detection_at, inferred_signal_loss_start_at, signal_loss_confirmed_at,
          missing_duration_sec, threshold_sec, status, pipeline, simulation_run_id, is_baseline, is_simulated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        [
          c.rfid_tag_id,
          c.tag_epc,
          c.product_id,
          c.store_id,
          c.store_zone_id,
          c.rfid_reader_id,
          c.last_detected_at,
          inferredStartIso,
          confirmedIso,
          Number(missingSec.toFixed(1)),
          thresholdSec,
          status,
          c.pipeline,
          simulationRunId ?? c.simulation_run_id ?? null,
          c.is_baseline,
          c.is_simulated,
        ]
      );

      await adb.run(
        `
        UPDATE interaction_sessions
        SET last_successful_detection_at = ?,
            inferred_signal_loss_start_at = ?,
            signal_loss_confirmed_at = ?
        WHERE id = ?
      `,
        [c.last_detected_at, inferredStartIso, confirmedIso, c.id]
      );

      created += 1;
    }

    return { evaluated: candidates.length, created, thresholdSec };
  }

  async function evaluateReaderHealth() {
    const thresholds = await getReaderThresholds();
    const notifSettings = await getNotificationSettingsAsync(adb);
    const nowMs = Date.now();

    const readers = await adb.all(`
      SELECT id, reader_code, name, status, last_heartbeat_at, is_live_hardware, integration_mode, is_active, pipeline
      FROM rfid_readers
      WHERE deleted_at IS NULL AND is_active = 1
    `);

    const updated = [];
    for (const r of readers) {
      if ((r.integration_mode === 'simulator' || r.pipeline === 'synthetic') && r.is_live_hardware === 0) {
        continue;
      }

      if (!r.last_heartbeat_at) {
        if (r.status !== 'unknown') {
          await adb.run(`UPDATE rfid_readers SET status = 'unknown' WHERE id = ?`, [r.id]);
        }
        continue;
      }

      const ageSec = (nowMs - new Date(r.last_heartbeat_at).getTime()) / 1000;
      let nextStatus = 'online';
      if (ageSec >= thresholds.offlineSec) nextStatus = 'offline';
      else if (ageSec >= thresholds.warningSec) nextStatus = 'warning';

      if (nextStatus !== r.status) {
        await adb.run(`UPDATE rfid_readers SET status = ?, updated_at = ? WHERE id = ?`, [
          nextStatus,
          new Date().toISOString(),
          r.id,
        ]);
        updated.push({ id: r.id, readerCode: r.reader_code, from: r.status, to: nextStatus });

        if (
          nextStatus === 'offline' &&
          r.is_live_hardware === 1 &&
          notifSettings.alertsEnabled &&
          notifSettings.alertReaderOffline
        ) {
          await createNotificationAsync(adb, {
            alertType: 'reader_offline',
            severity: 'error',
            title: `RFID Reader Offline: ${r.reader_code}`,
            message: `Live reader "${r.name}" (${r.reader_code}) has not reported a heartbeat within ${thresholds.offlineSec} seconds.`,
            resourceType: 'rfid_reader',
            resourceId: r.id,
          });
        }
      }
    }

    return { checked: readers.length, transitions: updated };
  }

  async function generateSimulatedEvents({ count = 5, storeId = null, simulationRunId = null } = {}) {
    let query = `
      SELECT t.epc, t.product_id, t.store_id, p.default_zone_id,
             r.reader_code, z.code AS zone_code
      FROM rfid_tags t
      JOIN products p ON p.id = t.product_id
      JOIN rfid_readers r ON r.store_id = t.store_id AND r.pipeline = 'synthetic' AND r.is_active = 1 AND r.deleted_at IS NULL
      LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.store_zone_id = p.default_zone_id AND rza.is_active = 1
      LEFT JOIN store_zones z ON z.id = COALESCE(rza.store_zone_id, r.store_zone_id)
      WHERE t.status = 'assigned'
        AND p.deleted_at IS NULL
        AND p.is_active = 1
        AND r.status NOT IN ('offline', 'disconnected')
        AND (rza.id IS NOT NULL OR r.store_zone_id = p.default_zone_id)
    `;
    const params = [];
    if (storeId) {
      query += ' AND t.store_id = ?';
      params.push(Number(storeId));
    }
    const candidates = await adb.all(query, params);
    if (!candidates.length) {
      return { ok: false, message: 'No assigned tag + active virtual reader pairs available for simulation.' };
    }

    const batch = [];
    for (let i = 0; i < count; i += 1) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      batch.push({
        eventId: `SIM-LIVE-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        tagEpc: pick.epc,
        readerCode: pick.reader_code,
        zoneCode: pick.zone_code || undefined,
        timestamp: new Date(Date.now() + i * 1000).toISOString(),
        rssi: Number((-44 - Math.random() * 24).toFixed(1)),
        antennaPort: (i % 4) + 1,
      });
    }

    const res = await ingestBatch(batch, {
      sourceType: 'simulator',
      isSimulated: true,
      pipeline: 'synthetic',
      simulationRunId,
      isBaseline: false,
      dataSourceLabel: 'SIMULATED',
    });
    logger?.debug('Generated simulated RFID events', { count: batch.length });
    return { ok: true, ...res };
  }

  return {
    ingestEvent,
    ingestBatch,
    parseCsvAndIngest,
    recordHeartbeat,
    evaluateSignalLoss,
    evaluateReaderHealth,
    generateSimulatedEvents,
  };
}
