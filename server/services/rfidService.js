import crypto from 'node:crypto';
import { withTransaction } from '../db/connection.js';
import { processEventIntoSession } from './sessionizationService.js';
import { createNotification, getNotificationSettings } from './notificationService.js';

export function createRfidService(db, { wsService = null, logger = null } = {}) {
  function getReaderThresholds() {
    const rows = db.prepare(`
      SELECT setting_key, setting_value
      FROM system_settings
      WHERE setting_key IN ('reader_warning_threshold_sec', 'reader_offline_threshold_sec')
    `).all();
    const map = Object.fromEntries(rows.map((r) => [r.setting_key, Number(r.setting_value)]));
    return {
      warningSec: Number.isFinite(map.reader_warning_threshold_sec) ? map.reader_warning_threshold_sec : 120,
      offlineSec: Number.isFinite(map.reader_offline_threshold_sec) ? map.reader_offline_threshold_sec : 300,
    };
  }

  function normalizeTimestamp(ts) {
    if (!ts) return new Date().toISOString();
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  function ingestEvent(payload, { sourceType = 'http', isSimulated = false } = {}) {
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

    const antennaPort = payload?.antennaPort ? Number(payload.antennaPort) : 1;
    const eventUid = payload?.eventId || payload?.eventUid
      ? String(payload.eventId || payload.eventUid).trim()
      : `EVT-${crypto.createHash('sha256').update(`${tagEpc}|${readerCode}|${normalizedTs}|${antennaPort}`).digest('hex').slice(0, 18).toUpperCase()}`;

    const existing = db.prepare('SELECT id, event_uid, status FROM rfid_events WHERE event_uid = ?').get(eventUid);
    if (existing) {
      return { ok: true, deduplicated: true, status: 'duplicate', eventId: existing.id, eventUid };
    }

    const reader = db.prepare(`
      SELECT id, reader_code, store_id, store_zone_id, is_active, is_live_hardware
      FROM rfid_readers
      WHERE reader_code = ? AND deleted_at IS NULL
    `).get(readerCode);

    const tag = db.prepare(`
      SELECT id, epc, product_id, store_id, status
      FROM rfid_tags
      WHERE epc = ?
    `).get(tagEpc);

    let eventStatus = 'processed';
    if (!reader || !reader.is_active) {
      eventStatus = 'unmapped_reader';
    } else if (!tag || !tag.product_id) {
      eventStatus = 'unmapped_tag';
    }

    const storeId = reader?.store_id ?? tag?.store_id ?? null;
    const storeZoneId = reader?.store_zone_id ?? null;
    const productId = tag?.product_id ?? null;

    const result = withTransaction(db, () => {
      const info = db.prepare(`
        INSERT INTO rfid_events (
          event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code,
          store_id, store_zone_id, product_id, rssi, antenna_port,
          event_timestamp, status, is_simulated, source_type, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        eventUid,
        tag?.id ?? null,
        tagEpc,
        reader?.id ?? null,
        readerCode,
        storeId,
        storeZoneId,
        productId,
        rssi,
        antennaPort,
        normalizedTs,
        eventStatus,
        isSimulated || sourceType === 'simulator' ? 1 : 0,
        sourceType,
        JSON.stringify(payload || {})
      );

      const insertedId = Number(info.lastInsertRowid);
      const insertedEvent = db.prepare('SELECT * FROM rfid_events WHERE id = ?').get(insertedId);

      if (reader) {
        db.prepare(`
          UPDATE rfid_readers
          SET last_event_at = ?,
              last_heartbeat_at = COALESCE(last_heartbeat_at, ?),
              status = CASE WHEN status = 'unknown' THEN 'online' ELSE status END,
              total_events = total_events + 1,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?
        `).run(normalizedTs, normalizedTs, reader.id);
      }

      if (tag) {
        db.prepare(`
          UPDATE rfid_tags
          SET last_seen_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?
        `).run(normalizedTs, tag.id);
      }

      let sessionResult = { action: 'skipped' };
      if (eventStatus === 'processed') {
        sessionResult = processEventIntoSession(db, insertedEvent);
      }

      // Reload event in case burst deduplication updated status
      const finalEvent = db.prepare(`
        SELECT e.*, p.name AS product_name, p.sku AS product_sku,
               s.name AS store_name, z.name AS zone_name, r.name AS reader_name
        FROM rfid_events e
        LEFT JOIN products p ON p.id = e.product_id
        LEFT JOIN stores s ON s.id = e.store_id
        LEFT JOIN store_zones z ON z.id = e.store_zone_id
        LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
        WHERE e.id = ?
      `).get(insertedId);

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

  function ingestBatch(eventsArray, options = {}) {
    const results = [];
    let processed = 0;
    let duplicates = 0;
    let rejected = 0;
    let unmapped = 0;

    for (const item of eventsArray) {
      const res = ingestEvent(item, options);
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

  function parseCsvAndIngest(csvText, options = {}) {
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
        timestamp: idxTs >= 0 && cols[idxTs] ? cols[idxTs] : new Date().toISOString(),
        rssi: idxRssi >= 0 && cols[idxRssi] ? Number(cols[idxRssi]) : -55,
      });
    }

    const summary = ingestBatch(batch, { sourceType: 'csv', isSimulated: Boolean(options.isSimulated) });
    return { ok: true, ...summary };
  }

  function recordHeartbeat({ readerCode, status = 'online', cpuTemp = null, signalNoise = null, firmwareVersion = null, uptimeSec = null, isSimulated = false }) {
    const reader = db.prepare('SELECT id, reader_code, name, is_live_hardware FROM rfid_readers WHERE reader_code = ? AND deleted_at IS NULL').get(readerCode);
    if (!reader) return { ok: false, message: 'Unknown reader code' };

    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO reader_heartbeats (rfid_reader_id, status, cpu_temp, signal_noise, firmware_version, uptime_sec, is_simulated, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(reader.id, status, cpuTemp, signalNoise, firmwareVersion, uptimeSec, isSimulated ? 1 : 0, nowIso);

    db.prepare(`
      UPDATE rfid_readers
      SET status = ?, last_heartbeat_at = ?, updated_at = ?
      WHERE id = ?
    `).run(status, nowIso, nowIso, reader.id);

    if (wsService) {
      wsService.broadcast('rfid:reader_status', { readerId: reader.id, readerCode: reader.reader_code, status, lastHeartbeatAt: nowIso });
    }

    return { ok: true, readerId: reader.id, status, recordedAt: nowIso };
  }

  function evaluateReaderHealth() {
    const thresholds = getReaderThresholds();
    const notifSettings = getNotificationSettings(db);
    const nowMs = Date.now();

    const readers = db.prepare(`
      SELECT id, reader_code, name, status, last_heartbeat_at, is_live_hardware, integration_mode, is_active
      FROM rfid_readers
      WHERE deleted_at IS NULL AND is_active = 1
    `).all();

    const updated = [];
    for (const r of readers) {
      // Simulator / virtual readers keep their configured simulation health unless explicitly updated
      if (r.integration_mode === 'simulator' && r.is_live_hardware === 0) {
        continue;
      }

      if (!r.last_heartbeat_at) {
        if (r.status !== 'unknown') {
          db.prepare(`UPDATE rfid_readers SET status = 'unknown' WHERE id = ?`).run(r.id);
        }
        continue;
      }

      const ageSec = (nowMs - new Date(r.last_heartbeat_at).getTime()) / 1000;
      let nextStatus = 'online';
      if (ageSec >= thresholds.offlineSec) nextStatus = 'offline';
      else if (ageSec >= thresholds.warningSec) nextStatus = 'warning';

      if (nextStatus !== r.status) {
        db.prepare(`UPDATE rfid_readers SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(nextStatus, r.id);
        updated.push({ id: r.id, readerCode: r.reader_code, from: r.status, to: nextStatus });

        // Never trigger false offline hardware alerts unless reader is configured as live hardware!
        if (
          nextStatus === 'offline' &&
          r.is_live_hardware === 1 &&
          notifSettings.alertsEnabled &&
          notifSettings.alertReaderOffline
        ) {
          createNotification(db, {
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

  function generateSimulatedEvents({ count = 5, storeId = null } = {}) {
    let query = `
      SELECT t.epc, t.product_id, t.store_id, p.default_zone_id,
             r.reader_code
      FROM rfid_tags t
      JOIN products p ON p.id = t.product_id
      JOIN product_categories c ON c.id = p.category_id
      JOIN rfid_readers r ON r.store_id = t.store_id AND r.store_zone_id = p.default_zone_id
      WHERE t.status = 'assigned'
        AND p.deleted_at IS NULL
        AND p.is_active = 1
        AND r.is_active = 1
        AND r.deleted_at IS NULL
    `;
    const params = [];
    if (storeId) {
      query += ' AND t.store_id = ?';
      params.push(Number(storeId));
    }
    const candidates = db.prepare(query).all(...params);
    if (!candidates.length) {
      return { ok: false, message: 'No assigned tag + active reader pairs available for simulation.' };
    }

    const batch = [];
    for (let i = 0; i < count; i += 1) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      batch.push({
        eventId: `SIM-LIVE-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        tagEpc: pick.epc,
        readerCode: pick.reader_code,
        timestamp: new Date(Date.now() + i * 1000).toISOString(),
        rssi: Number((-44 - Math.random() * 24).toFixed(1)),
        antennaPort: (i % 2) + 1,
      });
      // Keep simulator readers alive
      db.prepare(`UPDATE rfid_readers SET status = 'online', last_heartbeat_at = ? WHERE reader_code = ? AND is_live_hardware = 0`).run(new Date().toISOString(), pick.reader_code);
    }

    const res = ingestBatch(batch, { sourceType: 'simulator', isSimulated: true });
    logger?.debug('Generated simulated RFID events', { count: batch.length });
    return { ok: true, ...res };
  }

  return {
    ingestEvent,
    ingestBatch,
    parseCsvAndIngest,
    recordHeartbeat,
    evaluateReaderHealth,
    generateSimulatedEvents,
  };
}
