import crypto from 'node:crypto';
import { ensureAsyncDb, withTransaction } from '../db/connection.js';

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
      'signal_loss_threshold_sec',
      'return_rule_threshold_sec',
      'min_qualified_duration_sec',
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
    signalLossThresholdSec: Math.max(15, Number(map.signal_loss_threshold_sec || 90)),
    returnRuleThresholdSec: Math.max(15, Number(map.return_rule_threshold_sec || 120)),
    minQualifiedDurationSec: Math.max(0, Number(map.min_qualified_duration_sec || 2)),
    ruleVersion: String(map.session_rule_version || 'v2'),
  };
}

export function classifyDuration(durationSec, rules) {
  if (durationSec <= rules.shortMaxSec) return 'short';
  if (durationSec <= rules.mediumMaxSec) return 'medium';
  return 'long';
}

/**
 * Determine evidence-based outcome for a session:
 * - SOLD: Only if confirmed by a POS transaction in the same pipeline.
 * - RETURNED: If garment moved from fitting_room/checkout back to a display/promotional zone
 *             within or after returnRuleThresholdSec, OR followed a prior fitting_room session.
 * - TRIED: If session occurred in a fitting room zone (Z03/Z04 or zone_type = 'fitting_room').
 * - UNCLASSIFIED: Insufficient evidence for SOLD, TRIED, or RETURNED.
 */
export function evaluateSessionOutcome(db, sessionRow, rules) {
  const pipeline = sessionRow.pipeline || (sessionRow.is_simulated ? 'synthetic' : 'physical');
  const firstMs = new Date(sessionRow.first_detected_at).getTime();
  const lastMs = new Date(sessionRow.last_detected_at).getTime();

  // 1. POS Sale Confirmation check (same tag, same pipeline, within billing window)
  const windowStart = new Date(firstMs - 60 * 1000).toISOString();
  const windowEnd = new Date(lastMs + 1800 * 1000).toISOString();
  const posMatch = db.prepare(`
    SELECT id, transaction_ref, purchased_at
    FROM pos_transactions
    WHERE rfid_tag_id = ?
      AND pipeline = ?
      AND purchased_at >= ?
      AND purchased_at <= ?
    ORDER BY purchased_at ASC
    LIMIT 1
  `).get(sessionRow.rfid_tag_id, pipeline, windowStart, windowEnd);

  if (posMatch) {
    return {
      outcome: 'SOLD',
      outcomeReason: `POS sale confirmation (${posMatch.transaction_ref})`,
      posTransactionId: posMatch.id,
    };
  }

  // Inspect zone types for current and previous zone
  const zoneInfo = sessionRow.store_zone_id
    ? db.prepare('SELECT id, code, name, zone_type FROM store_zones WHERE id = ?').get(sessionRow.store_zone_id)
    : null;
  const prevZoneInfo = sessionRow.previous_zone_id
    ? db.prepare('SELECT id, code, name, zone_type FROM store_zones WHERE id = ?').get(sessionRow.previous_zone_id)
    : null;

  // 2. Return-to-rack rule: transition from fitting_room or checkout back to display/promotional
  const isDisplayLike = zoneInfo && ['display', 'promotional', 'aisle'].includes(zoneInfo.zone_type);
  const cameFromFittingOrBilling =
    prevZoneInfo && ['fitting_room', 'checkout'].includes(prevZoneInfo.zone_type);

  if (isDisplayLike && cameFromFittingOrBilling) {
    return {
      outcome: 'RETURNED',
      outcomeReason: `Returned from ${prevZoneInfo.name} to ${zoneInfo.name}`,
      posTransactionId: null,
    };
  }

  // Also check recent prior session for same tag within return window (e.g. fitting room -> return to rack)
  if (isDisplayLike) {
    const returnLookbackIso = new Date(firstMs - Math.max(rules.returnRuleThresholdSec, 900) * 1000).toISOString();
    const priorFitting = db.prepare(`
      SELECT s.id, z.zone_type, z.name AS zone_name, s.last_detected_at
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.rfid_tag_id = ?
        AND s.pipeline = ?
        AND s.id != ?
        AND s.last_detected_at >= ?
        AND s.last_detected_at <= ?
        AND z.zone_type IN ('fitting_room', 'checkout')
      ORDER BY s.last_detected_at DESC
      LIMIT 1
    `).get(sessionRow.rfid_tag_id, pipeline, sessionRow.id || 0, returnLookbackIso, sessionRow.first_detected_at);

    if (priorFitting) {
      const gapSec = (firstMs - new Date(priorFitting.last_detected_at).getTime()) / 1000;
      if (gapSec >= 0 && gapSec <= Math.max(rules.returnRuleThresholdSec * 4, 900)) {
        return {
          outcome: 'RETURNED',
          outcomeReason: `Returned to ${zoneInfo.name} ${Math.round(gapSec)}s after ${priorFitting.zone_name}`,
          posTransactionId: null,
        };
      }
    }
  }

  // 3. Fitting-room detection evidence -> TRIED
  if (zoneInfo?.zone_type === 'fitting_room') {
    return {
      outcome: 'TRIED',
      outcomeReason: `Detected in fitting room zone (${zoneInfo.name})`,
      posTransactionId: null,
    };
  }

  // 4. Default when evidence does not confirm SOLD, TRIED, or RETURNED
  return {
    outcome: 'UNCLASSIFIED',
    outcomeReason: zoneInfo
      ? `Display/zone activity in ${zoneInfo.name} without fitting-room or POS confirmation`
      : 'Insufficient zone or POS evidence',
    posTransactionId: null,
  };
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

  const pipeline = event.pipeline || (event.is_simulated ? 'synthetic' : 'physical');

  // Recover any open inferred/confirmed signal-loss record for this tag in the same pipeline
  db.prepare(`
    UPDATE signal_loss_events
    SET status = 'recovered'
    WHERE rfid_tag_id = ? AND pipeline = ? AND status IN ('inferred', 'confirmed')
  `).run(event.rfid_tag_id, pipeline);

  const latest = db.prepare(`
    SELECT *
    FROM interaction_sessions
    WHERE rfid_tag_id = ? AND pipeline = ?
    ORDER BY last_detected_at DESC, id DESC
    LIMIT 1
  `).get(event.rfid_tag_id, pipeline);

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
      db.prepare(`UPDATE rfid_events SET status = 'duplicate', event_type = 'duplicate' WHERE id = ?`).run(event.id);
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
      const isQualified = nextCount >= 2 || durationSec >= rules.minQualifiedDurationSec ? 1 : 0;

      const updatedRow = {
        ...latest,
        last_detected_at: event.event_timestamp,
        duration_sec: durationSec,
        detection_count: nextCount,
      };
      const outcomeEval = evaluateSessionOutcome(db, updatedRow, rules);

      db.prepare(`
        UPDATE interaction_sessions
        SET last_detected_at = ?,
            last_successful_detection_at = ?,
            duration_sec = ?,
            detection_count = ?,
            avg_rssi = ?,
            classification = ?,
            is_qualified = ?,
            outcome = ?,
            outcome_reason = ?,
            pos_transaction_id = ?,
            product_id = COALESCE(?, product_id),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        event.event_timestamp,
        event.event_timestamp,
        durationSec,
        nextCount,
        nextAvgRssi,
        classification,
        isQualified,
        outcomeEval.outcome,
        outcomeEval.outcomeReason,
        outcomeEval.posTransactionId,
        event.product_id,
        latest.id
      );

      return { action: 'extended', sessionId: latest.id, outcome: outcomeEval.outcome };
    }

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

    return insertNewSession(db, event, previousZoneId, rules, pipeline);
  }

  return insertNewSession(db, event, null, rules, pipeline);
}

function insertNewSession(db, event, previousZoneId, rules, pipeline) {
  const sessionCode = `SES-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const classification = classifyDuration(0, rules);

  // A zone transition or fitting room entry is qualified even on first detection; single isolated display ping awaits follow-up
  const zoneRow = event.store_zone_id
    ? db.prepare('SELECT zone_type FROM store_zones WHERE id = ?').get(event.store_zone_id)
    : null;
  const isQualified = previousZoneId || zoneRow?.zone_type === 'fitting_room' || zoneRow?.zone_type === 'checkout' || rules.minQualifiedDurationSec === 0 ? 1 : 0;

  const info = db.prepare(`
    INSERT INTO interaction_sessions (
      session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id,
      previous_zone_id, first_detected_at, last_detected_at, last_successful_detection_at,
      duration_sec, detection_count, avg_rssi, classification, status, is_simulated,
      pipeline, simulation_run_id, is_baseline, is_qualified, rule_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'closed', ?, ?, ?, ?, ?, ?)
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
    event.event_timestamp,
    event.rssi !== null && event.rssi !== undefined ? Number(event.rssi) : null,
    classification,
    event.is_simulated ? 1 : 0,
    pipeline,
    event.simulation_run_id ?? null,
    event.is_baseline ? 1 : 0,
    isQualified,
    rules.ruleVersion
  );

  const sessionId = Number(info.lastInsertRowid);
  const createdRow = db.prepare('SELECT * FROM interaction_sessions WHERE id = ?').get(sessionId);
  const outcomeEval = evaluateSessionOutcome(db, createdRow, rules);

  db.prepare(`
    UPDATE interaction_sessions
    SET outcome = ?, outcome_reason = ?, pos_transaction_id = ?
    WHERE id = ?
  `).run(outcomeEval.outcome, outcomeEval.outcomeReason, outcomeEval.posTransactionId, sessionId);

  return { action: 'created', sessionId, outcome: outcomeEval.outcome };
}

export function recalculateAllSessions(db, { pipelineFilter = null } = {}) {
  if (!db || typeof db.prepare !== 'function') {
    throw new Error('recalculateAllSessions() requires a synchronous SQLite handle; use recalculateAllSessionsAsync() for async/PostgreSQL.');
  }
  const rules = getSessionizationRules(db);
  return withTransaction(db, () => {
    if (pipelineFilter) {
      db.prepare('DELETE FROM interaction_sessions WHERE pipeline = ?').run(pipelineFilter);
      db.prepare(`
        UPDATE rfid_events
        SET status = 'processed', event_type = CASE WHEN event_type = 'duplicate' THEN 'detection' ELSE event_type END
        WHERE status = 'duplicate'
          AND pipeline = ?
          AND rfid_tag_id IS NOT NULL
          AND store_id IS NOT NULL
          AND raw_payload NOT LIKE '%"idempotencyDuplicate":true%'
      `).run(pipelineFilter);
    } else {
      db.exec('DELETE FROM interaction_sessions;');
      db.exec(`
        UPDATE rfid_events
        SET status = 'processed', event_type = CASE WHEN event_type = 'duplicate' THEN 'detection' ELSE event_type END
        WHERE status = 'duplicate'
          AND rfid_tag_id IS NOT NULL
          AND store_id IS NOT NULL
          AND raw_payload NOT LIKE '%"idempotencyDuplicate":true%';
      `);
    }

    const events = db.prepare(`
      SELECT *
      FROM rfid_events
      WHERE status = 'processed'
        AND rfid_tag_id IS NOT NULL
        AND store_id IS NOT NULL
        ${pipelineFilter ? 'AND pipeline = ?' : ''}
      ORDER BY event_timestamp ASC, id ASC
    `).all(...(pipelineFilter ? [pipelineFilter] : []));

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

export async function getSessionizationRulesAsync(db) {
  const adb = ensureAsyncDb(db);
  const rows = await adb.all(`
    SELECT setting_key, setting_value
    FROM system_settings
    WHERE setting_key IN (
      'session_inactivity_timeout_sec',
      'duplicate_window_sec',
      'short_session_max_sec',
      'medium_session_max_sec',
      'zone_transition_window_sec',
      'signal_loss_threshold_sec',
      'return_rule_threshold_sec',
      'min_qualified_duration_sec',
      'session_rule_version'
    )
  `);
  const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    inactivityTimeoutSec: Math.max(10, Number(map.session_inactivity_timeout_sec || 180)),
    duplicateWindowSec: Math.max(0, Number(map.duplicate_window_sec || 5)),
    shortMaxSec: Math.max(1, Number(map.short_session_max_sec || 15)),
    mediumMaxSec: Math.max(5, Number(map.medium_session_max_sec || 60)),
    zoneTransitionWindowSec: Math.max(10, Number(map.zone_transition_window_sec || 300)),
    signalLossThresholdSec: Math.max(15, Number(map.signal_loss_threshold_sec || 90)),
    returnRuleThresholdSec: Math.max(15, Number(map.return_rule_threshold_sec || 120)),
    minQualifiedDurationSec: Math.max(0, Number(map.min_qualified_duration_sec || 2)),
    ruleVersion: String(map.session_rule_version || 'v2'),
  };
}

export async function evaluateSessionOutcomeAsync(db, sessionRow, rules) {
  const adb = ensureAsyncDb(db);
  const pipeline = sessionRow.pipeline || (sessionRow.is_simulated ? 'synthetic' : 'physical');
  const firstMs = new Date(sessionRow.first_detected_at).getTime();
  const lastMs = new Date(sessionRow.last_detected_at).getTime();

  const windowStart = new Date(firstMs - 60 * 1000).toISOString();
  const windowEnd = new Date(lastMs + 1800 * 1000).toISOString();
  const posMatch = await adb.get(
    `
    SELECT id, transaction_ref, purchased_at
    FROM pos_transactions
    WHERE rfid_tag_id = ?
      AND pipeline = ?
      AND purchased_at >= ?
      AND purchased_at <= ?
    ORDER BY purchased_at ASC
    LIMIT 1
  `,
    [sessionRow.rfid_tag_id, pipeline, windowStart, windowEnd]
  );

  if (posMatch) {
    return {
      outcome: 'SOLD',
      outcomeReason: `POS sale confirmation (${posMatch.transaction_ref})`,
      posTransactionId: posMatch.id,
    };
  }

  const zoneInfo = sessionRow.store_zone_id
    ? await adb.get('SELECT id, code, name, zone_type FROM store_zones WHERE id = ?', [sessionRow.store_zone_id])
    : null;
  const prevZoneInfo = sessionRow.previous_zone_id
    ? await adb.get('SELECT id, code, name, zone_type FROM store_zones WHERE id = ?', [sessionRow.previous_zone_id])
    : null;

  const isDisplayLike = zoneInfo && ['display', 'promotional', 'aisle'].includes(zoneInfo.zone_type);
  const cameFromFittingOrBilling =
    prevZoneInfo && ['fitting_room', 'checkout'].includes(prevZoneInfo.zone_type);

  if (isDisplayLike && cameFromFittingOrBilling) {
    return {
      outcome: 'RETURNED',
      outcomeReason: `Returned from ${prevZoneInfo.name} to ${zoneInfo.name}`,
      posTransactionId: null,
    };
  }

  if (isDisplayLike) {
    const returnLookbackIso = new Date(firstMs - Math.max(rules.returnRuleThresholdSec, 900) * 1000).toISOString();
    const priorFitting = await adb.get(
      `
      SELECT s.id, z.zone_type, z.name AS zone_name, s.last_detected_at
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.rfid_tag_id = ?
        AND s.pipeline = ?
        AND s.id != ?
        AND s.last_detected_at >= ?
        AND s.last_detected_at <= ?
        AND z.zone_type IN ('fitting_room', 'checkout')
      ORDER BY s.last_detected_at DESC
      LIMIT 1
    `,
      [sessionRow.rfid_tag_id, pipeline, sessionRow.id || 0, returnLookbackIso, sessionRow.first_detected_at]
    );

    if (priorFitting) {
      const gapSec = (firstMs - new Date(priorFitting.last_detected_at).getTime()) / 1000;
      if (gapSec >= 0 && gapSec <= Math.max(rules.returnRuleThresholdSec * 4, 900)) {
        return {
          outcome: 'RETURNED',
          outcomeReason: `Returned to ${zoneInfo.name} ${Math.round(gapSec)}s after ${priorFitting.zone_name}`,
          posTransactionId: null,
        };
      }
    }
  }

  if (zoneInfo?.zone_type === 'fitting_room') {
    return {
      outcome: 'TRIED',
      outcomeReason: `Detected in fitting room zone (${zoneInfo.name})`,
      posTransactionId: null,
    };
  }

  return {
    outcome: 'UNCLASSIFIED',
    outcomeReason: zoneInfo
      ? `Display/zone activity in ${zoneInfo.name} without fitting-room or POS confirmation`
      : 'Insufficient zone or POS evidence',
    posTransactionId: null,
  };
}

async function insertNewSessionAsync(adb, event, previousZoneId, rules, pipeline) {
  const sessionCode = `SES-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const classification = classifyDuration(0, rules);

  const zoneRow = event.store_zone_id
    ? await adb.get('SELECT zone_type FROM store_zones WHERE id = ?', [event.store_zone_id])
    : null;
  const isQualified = previousZoneId || zoneRow?.zone_type === 'fitting_room' || zoneRow?.zone_type === 'checkout' || rules.minQualifiedDurationSec === 0 ? 1 : 0;

  const insertSql = `
    INSERT INTO interaction_sessions (
      session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id,
      previous_zone_id, first_detected_at, last_detected_at, last_successful_detection_at,
      duration_sec, detection_count, avg_rssi, classification, status, is_simulated,
      pipeline, simulation_run_id, is_baseline, is_qualified, rule_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'closed', ?, ?, ?, ?, ?, ?)
    ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
  `;
  const info = await adb.run(insertSql, [
    sessionCode,
    event.rfid_tag_id,
    event.product_id,
    event.store_id,
    event.store_zone_id,
    event.rfid_reader_id,
    previousZoneId,
    event.event_timestamp,
    event.event_timestamp,
    event.event_timestamp,
    event.rssi !== null && event.rssi !== undefined ? Number(event.rssi) : null,
    classification,
    event.is_simulated ? 1 : 0,
    pipeline,
    event.simulation_run_id ?? null,
    event.is_baseline ? 1 : 0,
    isQualified,
    rules.ruleVersion,
  ]);

  const sessionId = Number(info.lastInsertRowid);
  const createdRow = await adb.get('SELECT * FROM interaction_sessions WHERE id = ?', [sessionId]);
  const outcomeEval = await evaluateSessionOutcomeAsync(adb, createdRow, rules);

  await adb.run(
    `
    UPDATE interaction_sessions
    SET outcome = ?, outcome_reason = ?, pos_transaction_id = ?
    WHERE id = ?
  `,
    [outcomeEval.outcome, outcomeEval.outcomeReason, outcomeEval.posTransactionId, sessionId]
  );

  return { action: 'created', sessionId, outcome: outcomeEval.outcome };
}

export async function processEventIntoSessionAsync(db, event, rulesOverride = null) {
  if (!event || event.status !== 'processed' || !event.rfid_tag_id || !event.store_id) {
    return { action: 'skipped', reason: 'unmapped_or_invalid' };
  }
  const adb = ensureAsyncDb(db);
  const rules = rulesOverride || (await getSessionizationRulesAsync(adb));
  const eventMs = new Date(event.event_timestamp).getTime();
  if (!Number.isFinite(eventMs)) {
    return { action: 'skipped', reason: 'invalid_timestamp' };
  }

  const pipeline = event.pipeline || (event.is_simulated ? 'synthetic' : 'physical');

  await adb.run(
    `
    UPDATE signal_loss_events
    SET status = 'recovered'
    WHERE rfid_tag_id = ? AND pipeline = ? AND status IN ('inferred', 'confirmed')
  `,
    [event.rfid_tag_id, pipeline]
  );

  const latest = await adb.get(
    `
    SELECT *
    FROM interaction_sessions
    WHERE rfid_tag_id = ? AND pipeline = ?
    ORDER BY last_detected_at DESC, id DESC
    LIMIT 1
  `,
    [event.rfid_tag_id, pipeline]
  );

  if (latest) {
    const latestLastMs = new Date(latest.last_detected_at).getTime();
    const gapSec = (eventMs - latestLastMs) / 1000;
    const sameZone = latest.store_id === event.store_id && latest.store_zone_id === event.store_zone_id;

    if (
      sameZone &&
      latest.rfid_reader_id === event.rfid_reader_id &&
      gapSec >= 0 &&
      gapSec <= rules.duplicateWindowSec
    ) {
      await adb.run(`UPDATE rfid_events SET status = 'duplicate', event_type = 'duplicate' WHERE id = ?`, [event.id]);
      return { action: 'deduplicated', sessionId: latest.id };
    }

    if (sameZone && gapSec >= 0 && gapSec <= rules.inactivityTimeoutSec) {
      const firstMs = new Date(latest.first_detected_at).getTime();
      const durationSec = Math.max(0, Number(((eventMs - firstMs) / 1000).toFixed(2)));
      const nextCount = Number(latest.detection_count) + 1;
      const nextAvgRssi =
        event.rssi !== null && event.rssi !== undefined
          ? latest.avg_rssi !== null && latest.avg_rssi !== undefined
            ? Number((((Number(latest.avg_rssi) * Number(latest.detection_count)) + Number(event.rssi)) / nextCount).toFixed(2))
            : Number(event.rssi)
          : latest.avg_rssi;
      const classification = classifyDuration(durationSec, rules);
      const isQualified = nextCount >= 2 || durationSec >= rules.minQualifiedDurationSec ? 1 : 0;

      const updatedRow = {
        ...latest,
        last_detected_at: event.event_timestamp,
        duration_sec: durationSec,
        detection_count: nextCount,
      };
      const outcomeEval = await evaluateSessionOutcomeAsync(adb, updatedRow, rules);

      await adb.run(
        `
        UPDATE interaction_sessions
        SET last_detected_at = ?,
            last_successful_detection_at = ?,
            duration_sec = ?,
            detection_count = ?,
            avg_rssi = ?,
            classification = ?,
            is_qualified = ?,
            outcome = ?,
            outcome_reason = ?,
            pos_transaction_id = ?,
            product_id = COALESCE(?, product_id),
            updated_at = ?
        WHERE id = ?
      `,
        [
          event.event_timestamp,
          event.event_timestamp,
          durationSec,
          nextCount,
          nextAvgRssi,
          classification,
          isQualified,
          outcomeEval.outcome,
          outcomeEval.outcomeReason,
          outcomeEval.posTransactionId,
          event.product_id,
          new Date().toISOString(),
          latest.id,
        ]
      );

      return { action: 'extended', sessionId: latest.id, outcome: outcomeEval.outcome };
    }

    if (latest.status === 'active') {
      await adb.run(`UPDATE interaction_sessions SET status = 'closed', updated_at = ? WHERE id = ?`, [
        new Date().toISOString(),
        latest.id,
      ]);
    }

    const previousZoneId =
      latest.store_id === event.store_id &&
      latest.store_zone_id !== event.store_zone_id &&
      gapSec >= 0 &&
      gapSec <= rules.zoneTransitionWindowSec
        ? latest.store_zone_id
        : null;

    return insertNewSessionAsync(adb, event, previousZoneId, rules, pipeline);
  }

  return insertNewSessionAsync(adb, event, null, rules, pipeline);
}

export async function recalculateAllSessionsAsync(db, { pipelineFilter = null } = {}) {
  const adb = ensureAsyncDb(db);
  const rules = await getSessionizationRulesAsync(adb);
  return adb.transaction(async (tx) => {
    if (pipelineFilter) {
      await tx.run('DELETE FROM interaction_sessions WHERE pipeline = ?', [pipelineFilter]);
      await tx.run(
        `
        UPDATE rfid_events
        SET status = 'processed', event_type = CASE WHEN event_type = 'duplicate' THEN 'detection' ELSE event_type END
        WHERE status = 'duplicate'
          AND pipeline = ?
          AND rfid_tag_id IS NOT NULL
          AND store_id IS NOT NULL
          AND raw_payload NOT LIKE '%"idempotencyDuplicate":true%'
      `,
        [pipelineFilter]
      );
    } else {
      await tx.exec('DELETE FROM interaction_sessions;');
      await tx.exec(`
        UPDATE rfid_events
        SET status = 'processed', event_type = CASE WHEN event_type = 'duplicate' THEN 'detection' ELSE event_type END
        WHERE status = 'duplicate'
          AND rfid_tag_id IS NOT NULL
          AND store_id IS NOT NULL
          AND raw_payload NOT LIKE '%"idempotencyDuplicate":true%';
      `);
    }

    const events = await tx.all(
      `
      SELECT *
      FROM rfid_events
      WHERE status = 'processed'
        AND rfid_tag_id IS NOT NULL
        AND store_id IS NOT NULL
        ${pipelineFilter ? 'AND pipeline = ?' : ''}
      ORDER BY event_timestamp ASC, id ASC
    `,
      pipelineFilter ? [pipelineFilter] : []
    );

    let created = 0;
    let extended = 0;
    let deduplicated = 0;

    for (const ev of events) {
      const res = await processEventIntoSessionAsync(tx, ev, rules);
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
