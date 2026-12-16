/**
 * Pipeline B — Physical RFID Adapter (Future i-TEK Skanixa ZX-OH Integration)
 *
 * IMPORTANT:
 * - Kept strictly separate from Pipeline A (Synthetic RFID).
 * - Integration is currently PENDING until official Skanixa hardware documentation,
 *   protocol specifications, and sample production payloads are provided.
 * - Does NOT fabricate Skanixa APIs, MQTT topics, or live hardware connections.
 */

import { ensureAsyncDb } from '../db/connection.js';

export function createPhysicalAdapterService(db, { rfidService = null } = {}) {
  const adb = ensureAsyncDb(db);

  async function getStatus() {
    const setting = await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'physical_adapter_status'`);
    const physicalReaders = await adb.all(`
      SELECT id, reader_code, name, model, store_id, store_zone_id, status, last_heartbeat_at, last_event_at, total_events
      FROM rfid_readers
      WHERE deleted_at IS NULL AND pipeline = 'physical'
      ORDER BY id ASC
    `);

    const physicalStats = await adb.get(`
      SELECT
        COUNT(*) AS total_events,
        SUM(CASE WHEN status = 'processed' THEN 1 ELSE 0 END) AS processed_events,
        MAX(event_timestamp) AS last_event_at
      FROM rfid_events
      WHERE pipeline = 'physical'
    `);

    const physicalSessionsRow = await adb.get(`SELECT COUNT(*) AS cnt FROM interaction_sessions WHERE pipeline = 'physical'`);

    return {
      adapterName: 'Skanixa ZX-OH Physical Adapter',
      status: setting?.setting_value || 'pending',
      isConfigured: physicalReaders.length > 0,
      pendingNotice:
        'Physical Skanixa ZX-OH hardware integration is pending official vendor protocol specs and sample payloads. No live Skanixa connection is claimed.',
      supportedIngestionEndpoint: '/api/rfid/physical/ingest',
      authRequirement: 'Requires X-RFID-API-Key header or authenticated Operator/Administrator/Owner session with CSRF token.',
      readers: physicalReaders,
      stats: {
        totalEvents: Number(physicalStats?.total_events || 0),
        processedEvents: Number(physicalStats?.processed_events || 0),
        lastEventAt: physicalStats?.last_event_at || null,
        totalSessions: Number(physicalSessionsRow?.cnt || 0),
      },
    };
  }

  async function validatePhysicalPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return { valid: false, reason: 'Payload must be a JSON object.' };
    }
    const tagEpc = String(payload.tagEpc || payload.epc || '').trim().toUpperCase();
    const readerCode = String(payload.readerCode || payload.readerId || '').trim();
    if (!tagEpc || tagEpc.length < 4) {
      return { valid: false, reason: 'Valid EPC identifier (tagEpc or epc) is required.' };
    }
    if (!readerCode) {
      return { valid: false, reason: 'Physical readerCode is required.' };
    }
    if (payload.isSimulated === true || String(payload.pipeline || '').toLowerCase() === 'synthetic') {
      return { valid: false, reason: 'Synthetic payloads cannot enter Pipeline B (Physical RFID).' };
    }

    // Verify reader is registered as a physical reader (not a virtual simulator reader)
    const reader = await adb.get(`SELECT id, pipeline, is_live_hardware FROM rfid_readers WHERE reader_code = ? AND deleted_at IS NULL`, [
      readerCode,
    ]);
    if (reader && (reader.pipeline === 'synthetic' || reader.is_live_hardware === 0)) {
      return {
        valid: false,
        reason: `Reader ${readerCode} belongs to Pipeline A (Synthetic Virtual Readers) and cannot submit physical events.`,
      };
    }

    return {
      valid: true,
      normalized: {
        eventId: payload.eventId || payload.eventUid,
        tagEpc,
        readerCode,
        zoneCode: payload.zoneCode || undefined,
        timestamp: payload.timestamp || payload.eventTimestamp || new Date().toISOString(),
        rssi: payload.rssi ?? null,
        phaseDeg: payload.phaseDeg ?? null,
        antennaPort: payload.antennaPort ?? 1,
        eventType: payload.eventType || 'detection',
      },
    };
  }

  async function ingestPhysicalEvent(payload) {
    const check = await validatePhysicalPayload(payload);
    if (!check.valid) {
      return { ok: false, status: 'rejected', reason: check.reason };
    }
    if (!rfidService) {
      return { ok: false, status: 'rejected', reason: 'RFID ingestion service unavailable.' };
    }
    return rfidService.ingestEvent(check.normalized, {
      sourceType: 'http',
      isSimulated: false,
      pipeline: 'physical',
      isBaseline: false,
      dataSourceLabel: 'PHYSICAL_SKANIXA',
    });
  }

  return {
    getStatus,
    validatePhysicalPayload,
    ingestPhysicalEvent,
  };
}
