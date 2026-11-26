import crypto from 'node:crypto';
import { withTransaction } from '../db/connection.js';

export function getSessionizationRules(db) {
  const rows = db.prepare(`
    SELECT setting_key, setting_value
    FROM system_settings
    WHERE setting_key IN (
      'session_inactivity_timeout_sec',
      'duplicate_window_sec',
      'short_session_max_sec',
      'medium_session_max_sec',
      'zone_transition_window_sec',
      'session_rule_version'
    )
  `).all();

  const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    inactivityTimeoutSec: Math.max(10, Number(map.session_inactivity_timeout_sec || 180)),
    duplicateWindowSec: Math.max(0, Number(map.duplicate_window_sec || 5)),
    shortMaxSec: Math.max(1, Number(map.short_session_max_sec || 15)),
    mediumMaxSec: Math.max(5, Number(map.medium_session_max_sec || 60)),
    zoneTransitionWindowSec: Math.max(10, Number(map.zone_transition_window_sec || 300)),
    ruleVersion: String(map.session_rule_version || 'v1'),
  };
}

export function classifyDuration(durationSec, rules) {
  if (durationSec <= rules.shortMaxSec) return 'short';
  if (durationSec <= rules.mediumMaxSec) return 'medium';
  return 'long';
}

export function processEventIntoSession(db, event, rulesOverride = null) {
  if (!event || event.status !== 'processed' || !event.rfid_tag_id || !event.store_id) {
    return { action: 'skipped', reason: 'unmapped_or_invalid' };
  }

  const rules = rulesOverride || getSessionizationRules(db);
  const eventMs = new Date(event.event_timestamp).getTime();
  if (!Number.isFinite(eventMs)) {
    return { action: 'skipped', reason: 'invalid_timestamp' };
  }

  const latest = db.prepare(`
    SELECT *
    FROM interaction_sessions
    WHERE rfid_tag_id = ?
    ORDER BY last_detected_at DESC, id DESC
    LIMIT 1
  `).get(event.rfid_tag_id);

  if (latest) {
    const latestLastMs = new Date(latest.last_detected_at).getTime();
    const gapSec = (eventMs - latestLastMs) / 1000;
    const sameZone = latest.store_id === event.store_id && latest.store_zone_id === event.store_zone_id;

    // Duplicate/burst suppression within configured window at same reader & zone
    if (
      sameZone &&
      latest.rfid_reader_id === event.rfid_reader_id &&
      gapSec >= 0 &&
      gapSec <= rules.duplicateWindowSec
    ) {
      db.prepare(`UPDATE rfid_events SET status = 'duplicate' WHERE id = ?`).run(event.id);
      return { action: 'deduplicated', sessionId: latest.id };
    }

    // Extend active/recent session in same zone within inactivity timeout
    if (sameZone && gapSec >= 0 && gapSec <= rules.inactivityTimeoutSec) {
      const firstMs = new Date(latest.first_detected_at).getTime();
      const durationSec = Math.max(0, Number(((eventMs - firstMs) / 1000).toFixed(2)));
      const nextCount = latest.detection_count + 1;
      const nextAvgRssi =
        event.rssi !== null && event.rssi !== undefined
          ? latest.avg_rssi !== null && latest.avg_rssi !== undefined
            ? Number((((latest.avg_rssi * latest.detection_count) + Number(event.rssi)) / nextCount).toFixed(2))
            : Number(event.rssi)
          : latest.avg_rssi;
      const classification = classifyDuration(durationSec, rules);

      db.prepare(`
        UPDATE interaction_sessions
        SET last_detected_at = ?,
            duration_sec = ?,
            detection_count = ?,
            avg_rssi = ?,
            classification = ?,
            product_id = COALESCE(?, product_id),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        event.event_timestamp,
        durationSec,
        nextCount,
        nextAvgRssi,
        classification,
        event.product_id,
        latest.id
      );

      return { action: 'extended', sessionId: latest.id };
    }

    // Close previous session if moving to a new zone or exceeding inactivity timeout
    if (latest.status === 'active') {
      db.prepare(`UPDATE interaction_sessions SET status = 'closed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(latest.id);
    }

    const previousZoneId =
      latest.store_id === event.store_id &&
      latest.store_zone_id !== event.store_zone_id &&
      gapSec >= 0 &&
      gapSec <= rules.zoneTransitionWindowSec
        ? latest.store_zone_id
        : null;

    return insertNewSession(db, event, previousZoneId, rules);
  }

  return insertNewSession(db, event, null, rules);
}

function insertNewSession(db, event, previousZoneId, rules) {
  const sessionCode = `SES-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const classification = classifyDuration(0, rules);
  const info = db.prepare(`
    INSERT INTO interaction_sessions (
      session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id,
      previous_zone_id, first_detected_at, last_detected_at, duration_sec,
      detection_count, avg_rssi, classification, status, is_simulated, rule_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'closed', ?, ?)
  `).run(
    sessionCode,
    event.rfid_tag_id,
    event.product_id,
    event.store_id,
    event.store_zone_id,
    event.rfid_reader_id,
    previousZoneId,
    event.event_timestamp,
    event.event_timestamp,
    event.rssi !== null && event.rssi !== undefined ? Number(event.rssi) : null,
    classification,
    event.is_simulated ? 1 : 0,
    rules.ruleVersion
  );

  return { action: 'created', sessionId: Number(info.lastInsertRowid) };
}

export function recalculateAllSessions(db) {
  const rules = getSessionizationRules(db);
  return withTransaction(db, () => {
    db.exec('DELETE FROM interaction_sessions;');
    // Restore burst-suppressed duplicates that have valid tag+store mapping so rules can be re-evaluated cleanly
    db.exec(`
      UPDATE rfid_events
      SET status = 'processed'
      WHERE status = 'duplicate'
        AND rfid_tag_id IS NOT NULL
        AND store_id IS NOT NULL
        AND raw_payload NOT LIKE '%"idempotencyDuplicate":true%';
    `);

    const events = db.prepare(`
      SELECT *
      FROM rfid_events
      WHERE status = 'processed'
        AND rfid_tag_id IS NOT NULL
        AND store_id IS NOT NULL
      ORDER BY event_timestamp ASC, id ASC
    `).all();

    let created = 0;
    let extended = 0;
    let deduplicated = 0;

    for (const ev of events) {
      const res = processEventIntoSession(db, ev, rules);
      if (res.action === 'created') created += 1;
      else if (res.action === 'extended') extended += 1;
      else if (res.action === 'deduplicated') deduplicated += 1;
    }

    return {
      processedEvents: events.length,
      sessionsCreated: created,
      eventsExtended: extended,
      burstsDeduplicated: deduplicated,
      rules,
    };
  });
}
