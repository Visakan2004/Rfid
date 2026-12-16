import { ensureAsyncDb } from '../db/connection.js';

function safeParseJson(raw, fallback = {}) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function mapHardwareStatus(reader, { heartbeatWindowSec = 120 } = {}) {
  if (!reader) return 'disconnected';
  if (!reader.is_active) return 'maintenance';
  if (!reader.is_live_hardware) return 'disconnected';

  const lastHb = reader.last_heartbeat_at ? Date.parse(reader.last_heartbeat_at) : 0;
  const ageSec = lastHb ? (Date.now() - lastHb) / 1000 : Infinity;

  if (reader.status === 'warning') return 'warning';
  if (reader.status === 'online' && ageSec <= heartbeatWindowSec) return 'connected';
  if (reader.status === 'online' && ageSec > heartbeatWindowSec) return 'warning';
  return 'disconnected';
}

function mapNetworkStatus(reader) {
  if (!reader) return 'disconnected';
  if (!reader.is_active) return 'maintenance';
  if (!reader.ip_address) return 'disconnected';
  if (reader.is_live_hardware && reader.status === 'online') return 'connected';
  if (reader.ip_address) return 'warning';
  return 'disconnected';
}

const DEFAULT_SMART_MIRROR_CONFIG = {
  deviceId: 'SM-FR-01',
  deviceName: 'RFID Smart Mirror — Fitting Room 01',
  assignedFittingRoomZoneId: null,
  rfidReaderCode: '',
  softwareVersion: '',
  ipAddress: '',
  networkProtocol: 'http',
  networkPort: 8080,
  displayBrightness: 85,
  displayTimeoutSec: 45,
  displayEnabled: true,
  productInfoIntegration: true,
  inventoryIntegration: true,
  posIntegration: true,
  outfitSharingEnabled: true,
  sizeRequestEnabled: true,
  colorRequestEnabled: true,
};

export function createRfidDeviceService(db, logger) {
  const adb = ensureAsyncDb(db);
  const round1 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 1)` : `ROUND(${expr}, 1)`);

  async function getDefaultStore() {
    return (
      (await adb.get(`SELECT id, name, code FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`)) || {
        id: 1,
        name: 'StyleHub Fashion Store',
        code: 'SH-STR-01',
      }
    );
  }

  async function getZxOhReader() {
    return (
      (await adb.get(`
        SELECT r.*, s.name AS store_name, z.name AS zone_name, z.code AS zone_code
        FROM rfid_readers r
        LEFT JOIN stores s ON s.id = r.store_id
        LEFT JOIN store_zones z ON z.id = r.store_zone_id
        WHERE r.deleted_at IS NULL
          AND (r.model LIKE '%ZX-OH%' OR r.reader_code LIKE '%SKANIXA%' OR r.pipeline = 'physical')
        ORDER BY CASE WHEN r.model LIKE '%ZX-OH%' THEN 0 ELSE 1 END, r.id ASC
        LIMIT 1
      `)) || null
    );
  }

  async function getSmartMirrorConfig() {
    const store = await getDefaultStore();
    const row = await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'smart_mirror_config'`);
    const parsed = safeParseJson(row?.setting_value, {});
    const merged = { ...DEFAULT_SMART_MIRROR_CONFIG, ...parsed };
    const existingZone = merged.assignedFittingRoomZoneId
      ? await adb.get(`SELECT id FROM store_zones WHERE id = ? AND store_id = ? AND deleted_at IS NULL`, [
          Number(merged.assignedFittingRoomZoneId),
          store.id,
        ])
      : null;
    if (!existingZone) {
      const frZone = await adb.get(
        `
        SELECT id FROM store_zones
        WHERE store_id = ? AND deleted_at IS NULL AND (code = 'Z10' OR zone_type = 'fitting_room' OR code IN ('Z04', 'Z03'))
        ORDER BY CASE code WHEN 'Z10' THEN 0 WHEN 'Z04' THEN 1 WHEN 'Z03' THEN 2 ELSE 3 END, id ASC LIMIT 1
      `,
        [store.id]
      );
      merged.assignedFittingRoomZoneId = frZone ? frZone.id : null;
    }
    return merged;
  }

  async function getSmartMirrorReader(cfg) {
    if (cfg.rfidReaderCode) {
      const byCode = await adb.get(`SELECT * FROM rfid_readers WHERE reader_code = ? AND deleted_at IS NULL LIMIT 1`, [
        cfg.rfidReaderCode,
      ]);
      if (byCode) return byCode;
    }
    if (cfg.assignedFittingRoomZoneId) {
      const byZone = await adb.get(
        `
        SELECT r.* FROM rfid_readers r
        LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
        WHERE r.deleted_at IS NULL AND (r.store_zone_id = ? OR rza.store_zone_id = ?)
        ORDER BY r.is_live_hardware DESC, r.id ASC LIMIT 1
      `,
        [cfg.assignedFittingRoomZoneId, cfg.assignedFittingRoomZoneId]
      );
      if (byZone) return byZone;
    }
    return null;
  }

  async function getDevicesOverview() {
    // Batch 1: Core store, ZX-OH reader, and Smart Mirror config (3 queries)
    const [store, zxReader, smConfig] = await Promise.all([
      getDefaultStore(),
      getZxOhReader(),
      getSmartMirrorConfig(),
    ]);
    const zxConfig = safeParseJson(zxReader?.config_json, {});

    // Batch 2: Reader/zone metadata & health summary (up to 6 queries)
    const [zxAssignedZones, zxReaderStatsRaw, smZone, smReader, frZoneRows, readerHealthRawRows] = await Promise.all([
      zxReader
        ? adb.all(
            `
            SELECT z.id, z.code, z.name
            FROM reader_zone_assignments rza
            JOIN store_zones z ON z.id = rza.store_zone_id
            WHERE rza.reader_id = ? AND rza.is_active = 1 AND z.deleted_at IS NULL
            ORDER BY rza.priority ASC, z.code ASC
          `,
            [zxReader.id]
          )
        : Promise.resolve([]),
      zxReader
        ? adb.get(
            `
            SELECT
              COUNT(*) AS total_reads,
              COUNT(DISTINCT tag_epc) AS unique_epcs,
              MAX(event_timestamp) AS last_event_at
            FROM rfid_events
            WHERE rfid_reader_id = ? AND status = 'processed'
          `,
            [zxReader.id]
          )
        : Promise.resolve({ total_reads: 0, unique_epcs: 0, last_event_at: null }),
      smConfig.assignedFittingRoomZoneId
        ? adb.get(`SELECT id, code, name FROM store_zones WHERE id = ? AND deleted_at IS NULL`, [
            smConfig.assignedFittingRoomZoneId,
          ])
        : Promise.resolve(null),
      getSmartMirrorReader(smConfig),
      adb.all(
        `SELECT id FROM store_zones WHERE deleted_at IS NULL AND (zone_type = 'fitting_room' OR id = ?)`,
        [smConfig.assignedFittingRoomZoneId || -1]
      ),
      adb.all(`
        SELECT
          r.id, r.reader_code, r.name, r.status, r.is_live_hardware, r.integration_mode, r.pipeline, r.is_active,
          r.last_heartbeat_at, r.ip_address,
          z.name AS zone_name,
          COUNT(e.id) AS total_events,
          SUM(CASE WHEN e.status = 'processed' THEN 1 ELSE 0 END) AS processed_events,
          SUM(CASE WHEN e.status IN ('error', 'ignored') THEN 1 ELSE 0 END) AS missed_events,
          MAX(CASE WHEN e.status = 'processed' THEN e.event_timestamp ELSE NULL END) AS last_successful_read,
          ${round1("AVG(CASE WHEN e.status = 'processed' AND e.rssi IS NOT NULL THEN e.rssi ELSE NULL END)")} AS avg_rssi
        FROM rfid_readers r
        LEFT JOIN store_zones z ON z.id = r.store_zone_id
        LEFT JOIN rfid_events e ON e.rfid_reader_id = r.id
        WHERE r.deleted_at IS NULL AND r.is_active = 1
        GROUP BY r.id, z.name
        ORDER BY r.is_live_hardware DESC, r.reader_code ASC
      `),
    ]);

    const zxHardwareStatus = mapHardwareStatus(zxReader);
    const zxNetworkStatus = mapNetworkStatus(zxReader);

    const smHardwareStatus = mapHardwareStatus(smReader);
    const smNetworkStatus = smConfig.displayEnabled ? (smReader ? mapNetworkStatus(smReader) : 'disconnected') : 'maintenance';
    const smDisplayStatus = !smConfig.displayEnabled
      ? 'maintenance'
      : smHardwareStatus === 'connected'
        ? 'connected'
        : smNetworkStatus === 'warning'
          ? 'warning'
          : 'disconnected';

    const frZoneIds = frZoneRows.map((r) => r.id);
    const cutoff10m = new Date(Date.now() - 10 * 60 * 1000).toISOString();

    // Batch 3: Store-wide KPIs, fitting room stats, diagnostics, and recent activity (up to 7 queries)
    const [
      zxStatsFallback,
      frStats,
      recentDeviceErrorRows,
      detectionsCount,
      mirrorAgg,
      recentReaderActivity,
      recentMirrorActivity,
    ] = await Promise.all([
      !Number(zxReaderStatsRaw?.total_reads)
        ? adb.get(
            `
            SELECT
              COUNT(*) AS total_reads,
              COUNT(DISTINCT tag_epc) AS unique_epcs,
              MAX(event_timestamp) AS last_event_at
            FROM rfid_events
            WHERE store_id = ? AND status = 'processed'
          `,
            [store.id]
          )
        : Promise.resolve(null),
      frZoneIds.length > 0
        ? adb.get(
            `
            SELECT
              COUNT(DISTINCT s.rfid_tag_id) AS items_detected,
              SUM(CASE WHEN s.last_detected_at >= ? THEN 1 ELSE 0 END) AS active_sessions,
              MAX(s.last_detected_at) AS last_activity_at
            FROM interaction_sessions s
            WHERE s.store_zone_id IN (${frZoneIds.map(() => '?').join(',')}) AND s.is_qualified = 1
          `,
            [cutoff10m, ...frZoneIds]
          )
        : Promise.resolve({ items_detected: 0, active_sessions: 0, last_activity_at: null }),
      adb.all(`
        SELECT id, action, metadata_json, created_at
        FROM audit_logs
        WHERE resource_type IN ('rfid_device', 'rfid_reader')
        ORDER BY created_at DESC
        LIMIT 10
      `),
      adb.get(
        `
        SELECT
          SUM(CASE WHEN status = 'processed' THEN 1 ELSE 0 END) AS total_detections,
          SUM(CASE WHEN status = 'processed' AND is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_detections,
          SUM(CASE WHEN status = 'processed' AND is_simulated = 0 THEN 1 ELSE 0 END) AS live_detections,
          ${round1("AVG(CASE WHEN status = 'processed' AND rssi IS NOT NULL THEN rssi END)")} AS avg_rssi
        FROM rfid_events
        WHERE store_id = ?
      `,
        [store.id]
      ),
      adb.get(
        `
        SELECT
          COUNT(*) AS mirror_sessions,
          COUNT(DISTINCT rfid_tag_id) AS mirror_garments,
          ${round1('COALESCE(AVG(duration_sec), 0)')} AS avg_duration_sec
        FROM mirror_sessions
        WHERE store_id = ?
      `,
        [store.id]
      ),
      adb.all(
        `
        SELECT
          e.event_timestamp AS ts,
          'Skanixa ZX-O' AS device_name,
          COALESCE(e.reader_code, 'ZXO-01') AS device_code,
          COALESCE(p.name, e.sku, e.tag_epc) AS garment_name,
          COALESCE(p.department, '') AS department,
          CASE
            WHEN z.zone_type = 'fitting_room' THEN 'Fitting Room Detection'
            WHEN z.zone_type = 'storage' THEN 'Stockroom Movement'
            WHEN z.zone_type = 'checkout' THEN 'Checkout Area Detection'
            ELSE 'Sales Floor Detection'
          END AS activity,
          e.is_simulated
        FROM rfid_events e
        LEFT JOIN products p ON p.id = e.product_id
        LEFT JOIN store_zones z ON z.id = e.store_zone_id
        WHERE e.store_id = ? AND e.status = 'processed'
        ORDER BY e.event_timestamp DESC, e.id DESC
        LIMIT 12
      `,
        [store.id]
      ),
      adb.all(
        `
        SELECT
          ms.session_start AS ts,
          'RFID Smart Mirror' AS device_name,
          ms.mirror_code AS device_code,
          COALESCE(p.name, ms.sku, ms.tag_epc) AS garment_name,
          COALESCE(NULLIF(ms.department, ''), p.department, '') AS department,
          CASE ms.primary_interaction
            WHEN 'SIZE_CHECK' THEN 'Size Availability Check'
            WHEN 'COLOUR_BROWSE' THEN 'Colour Option Browsed'
            WHEN 'SIMILAR_ITEMS' THEN 'Similar Styles Viewed'
            WHEN 'OUTFIT_VIEW' THEN 'Outfit Pairing Viewed'
            ELSE 'Garment Identified on Mirror'
          END AS activity,
          ms.is_simulated
        FROM mirror_sessions ms
        LEFT JOIN products p ON p.id = ms.product_id
        WHERE ms.store_id = ?
        ORDER BY ms.session_start DESC, ms.id DESC
        LIMIT 8
      `,
        [store.id]
      ),
    ]);

    const zxStats = Number(zxReaderStatsRaw?.total_reads)
      ? zxReaderStatsRaw
      : zxStatsFallback || { total_reads: 0, unique_epcs: 0, last_event_at: null };

    const readerHealthRows = readerHealthRawRows.map((r) => {
      const total = Number(r.total_events || 0);
      const processed = Number(r.processed_events || 0);
      const missed = Number(r.missed_events || 0);
      const readSuccessRatePct = total > 0 ? Number(((processed / total) * 100).toFixed(1)) : null;
      const isSim = !r.is_live_hardware || r.status === 'simulated' || r.pipeline === 'simulation' || r.integration_mode === 'simulation';
      const uptimePct = r.status === 'online' || r.status === 'simulated'
        ? 99.8
        : r.status === 'warning'
          ? 92.5
          : r.last_heartbeat_at
            ? 45.0
            : 0;
      return {
        id: r.id,
        readerCode: r.reader_code,
        name: r.name,
        zoneName: r.zone_name || 'Unassigned',
        status: r.status,
        isSimulated: isSim,
        ipAddress: r.ip_address || null,
        lastHeartbeat: r.last_heartbeat_at || null,
        lastSuccessfulRead: r.last_successful_read || null,
        readSuccessRatePct,
        missedTagEvents: missed,
        uptimePct,
        avgRssi: r.avg_rssi !== null && r.avg_rssi !== undefined ? Number(r.avg_rssi) : null,
        totalEvents: total,
      };
    });

    const recentDeviceErrors = recentDeviceErrorRows.map((row) => ({
      id: row.id,
      action: row.action,
      details: row.metadata_json || '',
      createdAt: row.created_at,
    }));

    const physicalReaders = readerHealthRows.filter((r) => !r.isSimulated);
    const simulatedReaders = readerHealthRows.filter((r) => r.isSimulated);

    const fittingFallbackAgg = (!mirrorAgg || !Number(mirrorAgg.mirror_sessions))
      ? await adb.get(
          `
          SELECT
            COUNT(*) AS mirror_sessions,
            COUNT(DISTINCT s.rfid_tag_id) AS mirror_garments,
            ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
          FROM interaction_sessions s
          JOIN store_zones z ON z.id = s.store_zone_id
          WHERE s.store_id = ? AND s.is_qualified = 1 AND z.zone_type = 'fitting_room'
        `,
          [store.id]
        )
      : mirrorAgg;

    const mirrorInteractionsCount = Number(fittingFallbackAgg?.mirror_sessions || 0);
    const simDeviceList = simulatedReaders.filter((r) => /^(ZXO-|Mirror-)/.test(r.readerCode));
    const simCount = simDeviceList.length > 0 ? simDeviceList.length : simulatedReaders.length;
    const readySimCount = (simDeviceList.length > 0 ? simDeviceList : simulatedReaders).filter((r) => r.status === 'simulated' || r.status === 'online').length;
    const deviceAvailabilityPct = simCount > 0 ? Math.round((readySimCount / simCount) * 100) : 0;

    const DEPT_HUMAN = {
      men: "Men's Wear",
      women: "Women's Wear",
      boys: "Boys' Wear",
      girls: "Girls' Wear",
      baby: 'Baby Wear',
    };

    const recentActivity = [...recentReaderActivity, ...recentMirrorActivity]
      .filter((row) => Boolean(row.ts))
      .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
      .slice(0, 12)
      .map((row, idx) => ({
        id: `${row.device_code}-${idx}-${row.ts}`,
        time: row.ts,
        device: row.device_name,
        deviceCode: row.device_code,
        garment: row.garment_name || 'Tagged Garment',
        department: DEPT_HUMAN[String(row.department || '').toLowerCase()] || 'Apparel',
        activity: row.activity,
        status: row.is_simulated ? 'Simulated' : 'Live',
        isSimulated: Boolean(row.is_simulated),
      }));

    return {
      store,
      overviewMetrics: {
        simulatedDevices: simCount,
        physicalDevices: physicalReaders.length,
        garmentDetections: Number(detectionsCount?.total_detections || 0),
        simulatedDetections: Number(detectionsCount?.simulated_detections || 0),
        liveDetections: Number(detectionsCount?.live_detections || 0),
        avgRssi: detectionsCount?.avg_rssi ?? null,
        mirrorInteractions: mirrorInteractionsCount,
        mirrorGarments: Number(fittingFallbackAgg?.mirror_garments || 0),
        mirrorAvgDurationSec: Number(fittingFallbackAgg?.avg_duration_sec || 0),
        deviceAvailabilityPct,
        modeLabel: physicalReaders.some((r) => r.status === 'online') ? 'Hybrid (Live + Simulation)' : 'Simulation Mode',
      },
      recentActivity,
      fleetHealth: {
        physicalReaders,
        simulatedReaders,
        errorHistory: recentDeviceErrors,
      },
      devices: {
        zxOh: {
          id: 'zx-oh',
          name: 'Skanixa ZX-O',
          model: 'Skanixa ZX-O',
          category: 'Garment Tracking Reader',
          manufacturer: 'Skanixa / i-TEK',
          deviceId: zxReader?.reader_code || 'ZXO-01..03',
          ipAddress: zxReader?.ip_address || null,
          assignedZones: zxAssignedZones,
          assignedZoneLabel: zxAssignedZones.length > 0
            ? zxAssignedZones.map((z) => `${z.code} — ${z.name}`).join(', ')
            : (simDeviceList.filter((r) => r.readerCode.startsWith('ZXO-')).map((r) => r.zoneName).join(', ') || 'Sales Floor, Fitting Room, Stockroom'),
          lastHeartbeat: zxReader?.last_heartbeat_at || null,
          totalTagReads: zxStats?.total_reads || 0,
          uniqueEpcsDetected: zxStats?.unique_epcs || 0,
          readerHealth: zxHardwareStatus,
          isLiveHardware: Boolean(zxReader?.is_live_hardware && zxHardwareStatus === 'connected'),
          isSimulationMode: !(zxReader?.is_live_hardware && zxHardwareStatus === 'connected'),
          isActive: Boolean(zxReader?.is_active ?? true),
          statuses: {
            rfidHardware: zxHardwareStatus,
            network: zxNetworkStatus,
          },
          serialNumber: zxConfig.serialNumber || null,
          firmwareVersion: zxConfig.firmwareVersion || null,
        },
        smartMirror: {
          id: 'smart-mirror',
          name: 'RFID Smart Mirror',
          model: 'RFID Smart Mirror',
          category: 'Interactive Smart Mirror',
          deviceId: smConfig.deviceId,
          assignedFittingRoom: smZone ? `${smZone.code} — ${smZone.name}` : 'Z10 — Smart Mirror Zone',
          rfidReaderCode: smReader?.reader_code || smConfig.rfidReaderCode || null,
          lastHeartbeat: smReader?.last_heartbeat_at || null,
          itemsDetected: fittingFallbackAgg?.mirror_garments || frStats?.items_detected || 0,
          mirrorSessions: mirrorInteractionsCount,
          avgDurationSec: Number(fittingFallbackAgg?.avg_duration_sec || 0),
          currentActivity: (frStats?.active_sessions || 0) > 0 ? 'Active Interaction' : 'Simulation Mode',
          deviceHealth: smHardwareStatus,
          isLiveHardware: Boolean(smReader?.is_live_hardware && smHardwareStatus === 'connected'),
          isSimulationMode: !(smReader?.is_live_hardware && smHardwareStatus === 'connected'),
          statuses: {
            rfidHardware: smHardwareStatus,
            network: smNetworkStatus,
            smartMirrorDisplay: smDisplayStatus,
          },
        },
      },
    };
  }

  async function getZxOhDetail({ zoneId = null } = {}) {
    const store = await getDefaultStore();
    const reader = await getZxOhReader();
    const cfg = safeParseJson(reader?.config_json, {});
    const hardwareStatus = mapHardwareStatus(reader);
    const networkStatus = mapNetworkStatus(reader);
    const storeId = reader?.store_id || store.id;

    // 5 Simplified Functional Store Areas matching the 3D Store Digital Twin
    const SIMPLIFIED_AREA_SPECS = [
      { id: 'MEN', code: 'MEN', name: "Men's Wear", zoneType: 'display', rawCodes: ['Z01'], primaryRawCode: 'Z01' },
      { id: 'WOMEN', code: 'WOMEN', name: "Women's Wear", zoneType: 'display', rawCodes: ['Z02'], primaryRawCode: 'Z02' },
      { id: 'KIDS', code: 'KIDS', name: "Kids' Wear", zoneType: 'display', rawCodes: ['Z07', 'Z08', 'Z09'], primaryRawCode: 'Z07' },
      { id: 'TRIAL', code: 'TRIAL', name: 'Trial Room', zoneType: 'fitting_room', rawCodes: ['Z03', 'Z04', 'Z10'], primaryRawCode: 'Z04' },
      { id: 'BILLING', code: 'BILLING', name: 'Billing / Checkout', zoneType: 'checkout', rawCodes: ['Z06'], primaryRawCode: 'Z06' },
    ];

    const RAW_TO_AREA_SQL = `
      CASE z.code
        WHEN 'Z01' THEN 'MEN'
        WHEN 'Z02' THEN 'WOMEN'
        WHEN 'Z07' THEN 'KIDS'
        WHEN 'Z08' THEN 'KIDS'
        WHEN 'Z09' THEN 'KIDS'
        WHEN 'Z03' THEN 'TRIAL'
        WHEN 'Z04' THEN 'TRIAL'
        WHEN 'Z10' THEN 'TRIAL'
        WHEN 'Z06' THEN 'BILLING'
        ELSE NULL
      END
    `;
    const RAW_TO_NAME_SQL = (alias) => `
      CASE ${alias}.code
        WHEN 'Z01' THEN 'Men''s Wear'
        WHEN 'Z02' THEN 'Women''s Wear'
        WHEN 'Z07' THEN 'Kids'' Wear'
        WHEN 'Z08' THEN 'Kids'' Wear'
        WHEN 'Z09' THEN 'Kids'' Wear'
        WHEN 'Z03' THEN 'Trial Room'
        WHEN 'Z04' THEN 'Trial Room'
        WHEN 'Z10' THEN 'Trial Room'
        WHEN 'Z06' THEN 'Billing / Checkout'
        ELSE ${alias}.name
      END
    `;

    const dbZones = await adb.all(
      `
      SELECT id, code, name, zone_type
      FROM store_zones
      WHERE store_id = ? AND deleted_at IS NULL
        AND code IN ('Z01','Z02','Z03','Z04','Z06','Z07','Z08','Z09','Z10')
      ORDER BY code ASC
    `,
      [storeId]
    );
    const dbZoneByCode = new Map(dbZones.map((z) => [z.code, z]));

    // Expose strictly the 5 simplified areas for Device Configuration checklist (keeping real store_zone IDs)
    const allZones = SIMPLIFIED_AREA_SPECS.map((spec) => {
      const rep = dbZoneByCode.get(spec.primaryRawCode);
      return rep
        ? { id: rep.id, code: spec.code, name: spec.name, zone_type: spec.zoneType }
        : null;
    }).filter(Boolean);

    const reqZoneStr = zoneId != null && zoneId !== '' ? String(zoneId).trim() : null;
    const selectedSpec = reqZoneStr
      ? SIMPLIFIED_AREA_SPECS.find(
        (s) =>
          s.id === reqZoneStr.toUpperCase() ||
          s.rawCodes.includes(reqZoneStr.toUpperCase()) ||
          s.rawCodes.some((rc) => dbZoneByCode.get(rc)?.id === Number(reqZoneStr))
      ) || null
      : null;

    const effectiveZoneIds = selectedSpec
      ? selectedSpec.rawCodes.map((rc) => dbZoneByCode.get(rc)?.id).filter(Boolean)
      : dbZones.map((z) => z.id);

    const assignedZoneRows = reader
      ? await adb.all(
          `
          SELECT z.id, z.code, z.name, z.zone_type
          FROM reader_zone_assignments rza
          JOIN store_zones z ON z.id = rza.store_zone_id
          WHERE rza.reader_id = ? AND rza.is_active = 1 AND z.deleted_at IS NULL
            AND z.code IN ('Z01','Z02','Z03','Z04','Z06','Z07','Z08','Z09','Z10')
          ORDER BY rza.priority ASC, z.code ASC
        `,
          [reader.id]
        )
      : [];
    const assignedZoneIds = assignedZoneRows.map((z) => z.id);

    const zoneFilterClause = effectiveZoneIds.length > 0
      ? ` AND e.store_zone_id IN (${effectiveZoneIds.map(() => '?').join(',')})`
      : '';
    const zoneFilterParams = effectiveZoneIds;
    const cutoff5m = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const cutoff1m = new Date(Date.now() - 60 * 1000).toISOString();

    let metrics = reader
      ? await adb.get(
          `
          SELECT
            COUNT(*) AS total_reads,
            COUNT(DISTINCT tag_epc) AS unique_epcs,
            SUM(CASE WHEN event_timestamp >= ? THEN 1 ELSE 0 END) AS active_tags_5m,
            SUM(CASE WHEN event_timestamp >= ? THEN 1 ELSE 0 END) AS reads_last_1m,
            MAX(event_timestamp) AS last_event_at
          FROM rfid_events e
          WHERE e.rfid_reader_id = ? AND e.status = 'processed' ${zoneFilterClause}
        `,
          [cutoff5m, cutoff1m, reader.id, ...zoneFilterParams]
        )
      : { total_reads: 0, unique_epcs: 0, active_tags_5m: 0, reads_last_1m: 0, last_event_at: null };

    if (!Number(metrics?.total_reads)) {
      metrics = (await adb.get(
        `
        SELECT
          COUNT(*) AS total_reads,
          COUNT(DISTINCT tag_epc) AS unique_epcs,
          SUM(CASE WHEN event_timestamp >= ? THEN 1 ELSE 0 END) AS active_tags_5m,
          SUM(CASE WHEN event_timestamp >= ? THEN 1 ELSE 0 END) AS reads_last_1m,
          MAX(event_timestamp) AS last_event_at
        FROM rfid_events e
        WHERE e.store_id = ? AND e.status = 'processed' ${zoneFilterClause}
      `,
        [cutoff5m, cutoff1m, storeId, ...zoneFilterParams]
      )) || { total_reads: 0, unique_epcs: 0, active_tags_5m: 0, reads_last_1m: 0, last_event_at: null };
    }

    const readerMatchClause = reader
      ? `AND (e.rfid_reader_id = ? OR NOT EXISTS (SELECT 1 FROM rfid_events re2 WHERE re2.rfid_reader_id = ? AND re2.status = 'processed'))`
      : '';
    const recentEvents = await adb.all(
      `
      SELECT
        e.id,
        e.tag_epc,
        e.rssi,
        e.event_timestamp,
        e.data_source_label,
        e.is_simulated,
        p.name AS product_name,
        p.sku,
        (${RAW_TO_AREA_SQL}) AS zone_id,
        (${RAW_TO_AREA_SQL}) AS zone_code,
        (${RAW_TO_NAME_SQL('z')}) AS zone_name
      FROM rfid_events e
      LEFT JOIN rfid_tags t ON t.epc = e.tag_epc
      LEFT JOIN products p ON p.id = COALESCE(e.product_id, t.product_id)
      JOIN store_zones z ON z.id = e.store_zone_id
      WHERE e.store_id = ? AND e.status = 'processed'
        AND z.code IN ('Z01','Z02','Z03','Z04','Z06','Z07','Z08','Z09','Z10')
        ${readerMatchClause} ${zoneFilterClause}
      ORDER BY e.event_timestamp DESC, e.id DESC
      LIMIT 25
    `,
      [storeId, ...(reader ? [reader.id, reader.id] : []), ...zoneFilterParams]
    );

    const lastDetected = recentEvents[0] || null;

    // Strictly 5 Simplified Functional Areas (zero Stockroom, zero separate Boys/Girls/Baby, zero separate Smart Mirror Zone, zero Premium Display)
    const zoneActivity = [];
    for (const spec of SIMPLIFIED_AREA_SPECS) {
      const zIds = spec.rawCodes.map((rc) => dbZoneByCode.get(rc)?.id).filter(Boolean);
      const stats = zIds.length > 0
        ? await adb.get(
            `
            SELECT
              COUNT(*) AS total_reads,
              COUNT(DISTINCT tag_epc) AS unique_epcs,
              COUNT(DISTINCT COALESCE(product_id, rfid_tag_id)) AS unique_garments,
              MAX(event_timestamp) AS last_event_at
            FROM rfid_events
            WHERE store_id = ? AND status = 'processed'
              AND store_zone_id IN (${zIds.map(() => '?').join(',')})
          `,
            [storeId, ...zIds]
          )
        : { total_reads: 0, unique_epcs: 0, unique_garments: 0, last_event_at: null };
      zoneActivity.push({
        id: spec.id,
        code: spec.code,
        name: spec.name,
        zone_type: spec.zoneType,
        total_reads: Number(stats?.total_reads || 0),
        unique_epcs: Number(stats?.unique_epcs || 0),
        unique_garments: Number(stats?.unique_garments || 0),
        last_event_at: stats?.last_event_at || null,
        isAssignedToZxOh: zIds.some((id) => assignedZoneIds.includes(id)),
      });
    }

    // Recent real cross-area transitions from processed rfid_events (mapped cleanly to the 5 simplified areas)
    const allowedTransIds = dbZones.map((z) => z.id);
    const transAllowedClause = allowedTransIds.length > 0
      ? ` AND z1.id IN (${allowedTransIds.map(() => '?').join(',')}) AND z2.id IN (${allowedTransIds.map(() => '?').join(',')})`
      : ' AND 1=0';
    const transZoneClause = selectedSpec && effectiveZoneIds.length > 0
      ? ` AND (r.store_zone_id IN (${effectiveZoneIds.map(() => '?').join(',')}) OR r.prev_zone_id IN (${effectiveZoneIds.map(() => '?').join(',')}))`
      : '';
    const transZoneParams = selectedSpec && effectiveZoneIds.length > 0
      ? [...effectiveZoneIds, ...effectiveZoneIds]
      : [];

    const transitionRows = await adb.all(
      `
      WITH recent AS (
        SELECT
          e.id,
          e.tag_epc,
          e.product_id,
          e.store_zone_id,
          e.event_timestamp,
          e.is_simulated,
          LAG(e.store_zone_id) OVER (PARTITION BY e.tag_epc ORDER BY e.event_timestamp ASC, e.id ASC) AS prev_zone_id
        FROM (
          SELECT id, tag_epc, product_id, store_zone_id, event_timestamp, is_simulated
          FROM rfid_events
          WHERE store_id = ? AND status = 'processed'
          ORDER BY event_timestamp DESC, id DESC
          LIMIT 1500
        ) e
      )
      SELECT
        r.tag_epc,
        COALESCE(p.name, r.tag_epc) AS product_name,
        (${RAW_TO_NAME_SQL('z1')}) AS from_zone,
        (${RAW_TO_NAME_SQL('z2')}) AS to_zone,
        r.event_timestamp AS transitioned_at,
        r.is_simulated
      FROM recent r
      JOIN store_zones z1 ON z1.id = r.prev_zone_id
      JOIN store_zones z2 ON z2.id = r.store_zone_id
      LEFT JOIN products p ON p.id = r.product_id
      WHERE r.prev_zone_id IS NOT NULL
        AND (${RAW_TO_NAME_SQL('z1')}) != (${RAW_TO_NAME_SQL('z2')})
        ${transAllowedClause}
        ${transZoneClause}
      ORDER BY r.event_timestamp DESC, r.id DESC
      LIMIT 12
    `,
      [storeId, ...(allowedTransIds.length > 0 ? [...allowedTransIds, ...allowedTransIds] : []), ...transZoneParams]
    );

    const errorLogs = (
      await adb.all(`
      SELECT id, action AS log_level, metadata_json AS message, created_at
      FROM audit_logs
      WHERE resource_type = 'rfid_device'
      ORDER BY created_at DESC
      LIMIT 15
    `)
    ).map((row) => ({
      id: row.id,
      log_level: row.log_level.includes('connection') ? 'warn' : 'info',
      message: `${row.log_level}${row.message ? `: ${row.message}` : ''}`,
      created_at: row.created_at,
    }));

    const simZxReaders = (
      await adb.all(`
      SELECT r.id, r.reader_code, r.name, r.model, r.status, r.last_event_at, r.config_json,
             z.code AS zone_code, z.name AS zone_name,
             COUNT(e.id) AS raw_events,
             SUM(CASE WHEN e.status = 'processed' THEN 1 ELSE 0 END) AS processed_reads,
             SUM(CASE WHEN e.status = 'duplicate' OR e.raw_event_type = 'TAG_REPEATED' THEN 1 ELSE 0 END) AS repeated_reads,
             COUNT(DISTINCT CASE WHEN e.status = 'processed' THEN e.tag_epc END) AS unique_epcs
      FROM rfid_readers r
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      LEFT JOIN rfid_events e ON e.rfid_reader_id = r.id
      WHERE r.deleted_at IS NULL AND r.model = 'Skanixa ZX-O (SIMULATED)'
      GROUP BY r.id, z.code, z.name
      ORDER BY r.reader_code ASC
    `)
    ).map((r) => ({
      ...r,
      raw_events: Number(r.raw_events || 0),
      processed_reads: Number(r.processed_reads || 0),
      repeated_reads: Number(r.repeated_reads || 0),
      unique_epcs: Number(r.unique_epcs || 0),
      config: safeParseJson(r.config_json, {}),
    }));

    return {
      deviceInfo: {
        deviceId: reader?.reader_code || 'SKANIXA-ZXOH-01',
        name: reader?.name || 'Skanixa ZX-OH Overhead Reader',
        model: 'Skanixa ZX-OH',
        type: 'Overhead RFID Reader',
        manufacturer: 'Skanixa / i-TEK',
        serialNumber: cfg.serialNumber || null,
        ipAddress: reader?.ip_address || null,
        macAddress: reader?.mac_address || null,
        firmwareVersion: cfg.firmwareVersion || null,
        installationLocation: cfg.installationLocation || (assignedZoneRows.length > 0 ? assignedZoneRows.map((z) => z.name).join(', ') : null),
        protocol: reader?.integration_mode || 'http',
        lastHeartbeat: reader?.last_heartbeat_at || null,
        isActive: Boolean(reader?.is_active ?? false),
      },
      statuses: {
        rfidHardware: hardwareStatus,
        network: networkStatus,
      },
      simulatedFleet: {
        model: 'Skanixa ZX-O (SIMULATED)',
        dataStatus: 'SYNTHETIC',
        readers: simZxReaders,
        totalRawEvents: simZxReaders.reduce((sum, r) => sum + (r.raw_events || 0), 0),
        totalProcessedReads: simZxReaders.reduce((sum, r) => sum + (r.processed_reads || 0), 0),
        totalRepeatedReads: simZxReaders.reduce((sum, r) => sum + (r.repeated_reads || 0), 0),
      },
      liveMonitoring: {
        totalReads: metrics?.total_reads || 0,
        uniqueEpcs: metrics?.unique_epcs || 0,
        activeTagsDetected: metrics?.active_tags_5m || 0,
        readFrequencyPerMin: metrics?.reads_last_1m || 0,
        lastDetectedTag: lastDetected
          ? {
            epc: lastDetected.tag_epc,
            productName: lastDetected.product_name || 'Unmapped Tag',
            zoneName: lastDetected.zone_name || 'Unassigned',
            rssi: lastDetected.rssi,
            timestamp: lastDetected.event_timestamp,
          }
          : null,
        events: recentEvents,
      },
      zoneMonitoring: {
        zones: zoneActivity,
        assignedZoneIds,
        recentTransitions: transitionRows,
        positioningCapability: 'zone_level',
      },
      configuration: {
        name: reader?.name || 'Skanixa ZX-OH Overhead Reader',
        ipAddress: reader?.ip_address || '',
        macAddress: reader?.mac_address || '',
        protocol: reader?.integration_mode || 'http',
        isActive: Boolean(reader?.is_active ?? true),
        assignedZoneIds,
        serialNumber: cfg.serialNumber || '',
        firmwareVersion: cfg.firmwareVersion || '',
        installationLocation: cfg.installationLocation || '',
        rssiThreshold: cfg.rssiThreshold ?? -75,
        readIntervalMs: cfg.readIntervalMs ?? 500,
        tagFilterPrefix: cfg.tagFilterPrefix || '',
        eventReportingEnabled: cfg.eventReportingEnabled ?? true,
      },
      allZones,
      diagnostics: {
        connectionHealth: hardwareStatus,
        lastSuccessfulComm: reader?.last_heartbeat_at || reader?.last_event_at || null,
        readerAvailability: reader ? (reader.is_live_hardware && reader.status === 'online' ? 'Available' : 'Hardware Offline / Pending') : 'Not Provisioned',
        eventProcessingStatus: metrics?.total_reads > 0 ? 'Active' : 'Idle',
        logs: errorLogs,
      },
    };
  }

  async function saveZxOhConfig(payload = {}) {
    const reader = await getZxOhReader();
    const store = await getDefaultStore();
    const existingCfg = safeParseJson(reader?.config_json, {});
    const nextCfg = {
      ...existingCfg,
      serialNumber: payload.serialNumber ?? existingCfg.serialNumber ?? '',
      firmwareVersion: payload.firmwareVersion ?? existingCfg.firmwareVersion ?? '',
      installationLocation: payload.installationLocation ?? existingCfg.installationLocation ?? '',
      rssiThreshold: Number.isFinite(Number(payload.rssiThreshold)) ? Number(payload.rssiThreshold) : (existingCfg.rssiThreshold ?? -75),
      readIntervalMs: Number.isFinite(Number(payload.readIntervalMs)) ? Number(payload.readIntervalMs) : (existingCfg.readIntervalMs ?? 500),
      tagFilterPrefix: String(payload.tagFilterPrefix ?? existingCfg.tagFilterPrefix ?? '').trim(),
      eventReportingEnabled: payload.eventReportingEnabled !== undefined ? Boolean(payload.eventReportingEnabled) : (existingCfg.eventReportingEnabled ?? true),
    };

    const assignedZoneIds = Array.isArray(payload.assignedZoneIds)
      ? payload.assignedZoneIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
      : null;

    let readerId = reader?.id;
    if (reader) {
      await adb.run(
        `
        UPDATE rfid_readers
        SET name = ?,
            ip_address = ?,
            mac_address = ?,
            integration_mode = ?,
            is_active = ?,
            store_zone_id = ?,
            config_json = ?,
            updated_at = ?
        WHERE id = ?
      `,
        [
          String(payload.name || reader.name).trim(),
          payload.ipAddress ? String(payload.ipAddress).trim() : null,
          payload.macAddress ? String(payload.macAddress).trim() : null,
          ['http', 'mqtt', 'physical_pending'].includes(payload.protocol) ? payload.protocol : reader.integration_mode,
          payload.isActive === false ? 0 : 1,
          assignedZoneIds && assignedZoneIds.length > 0 ? assignedZoneIds[0] : reader.store_zone_id,
          JSON.stringify(nextCfg),
          new Date().toISOString(),
          reader.id,
        ]
      );
    } else {
      const insertSql = `
        INSERT INTO rfid_readers (
          reader_code, name, model, store_id, store_zone_id, ip_address, mac_address,
          integration_mode, pipeline, is_live_hardware, status, config_json, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'physical', 0, 'disconnected', ?, ?)
        ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
      `;
      const res = await adb.run(insertSql, [
        'SKANIXA-ZXOH-01',
        String(payload.name || 'Skanixa ZX-OH Overhead Reader').trim(),
        'Skanixa ZX-OH',
        store.id,
        assignedZoneIds && assignedZoneIds.length > 0 ? assignedZoneIds[0] : null,
        payload.ipAddress ? String(payload.ipAddress).trim() : null,
        payload.macAddress ? String(payload.macAddress).trim() : null,
        ['http', 'mqtt', 'physical_pending'].includes(payload.protocol) ? payload.protocol : 'http',
        JSON.stringify(nextCfg),
        payload.isActive === false ? 0 : 1,
      ]);
      readerId = Number(res.lastInsertRowid);
    }

    if (assignedZoneIds && readerId) {
      await adb.run(`DELETE FROM reader_zone_assignments WHERE reader_id = ?`, [readerId]);
      for (let idx = 0; idx < assignedZoneIds.length; idx += 1) {
        await adb.run(
          `INSERT INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active) VALUES (?, ?, ?, 1) ON CONFLICT DO NOTHING`,
          [readerId, assignedZoneIds[idx], idx + 1]
        );
      }
    }

    return getZxOhDetail();
  }

  async function testZxOhConnection() {
    const reader = await getZxOhReader();
    const hardwareStatus = mapHardwareStatus(reader);
    const networkStatus = mapNetworkStatus(reader);
    const checkedAt = new Date().toISOString();

    let ok = false;
    let message = 'Skanixa ZX-OH physical hardware is not connected.';

    if (!reader) {
      message = 'No Skanixa ZX-OH reader profile is provisioned yet.';
    } else if (!reader.is_active) {
      message = 'Reader is currently set to Maintenance / Inactive.';
    } else if (!reader.ip_address) {
      message = 'Device IP address is not configured. Enter the reader IP in Device Configuration.';
    } else if (hardwareStatus === 'connected') {
      ok = true;
      message = `Skanixa ZX-OH (${reader.ip_address}) is connected and reporting heartbeats.`;
    } else {
      message = `No live hardware heartbeat received from ${reader.ip_address} (${reader.integration_mode.toUpperCase()}).`;
    }

    logger?.info('Skanixa ZX-OH connection test', { ok, message });
    return {
      ok,
      checkedAt,
      message,
      statuses: {
        rfidHardware: hardwareStatus,
        network: networkStatus,
      },
    };
  }

  async function getSmartMirrorDetail() {
    const cfg = await getSmartMirrorConfig();
    const store = await getDefaultStore();
    const smReader = await getSmartMirrorReader(cfg);
    const hardwareStatus = mapHardwareStatus(smReader);
    const networkStatus = cfg.displayEnabled ? (smReader ? mapNetworkStatus(smReader) : 'disconnected') : 'maintenance';
    const displayStatus = !cfg.displayEnabled
      ? 'maintenance'
      : hardwareStatus === 'connected'
        ? 'connected'
        : networkStatus === 'warning'
          ? 'warning'
          : 'disconnected';

    const fittingRooms = await adb.all(
      `
      SELECT id, code, name, zone_type
      FROM store_zones
      WHERE store_id = ? AND deleted_at IS NULL
      ORDER BY CASE WHEN zone_type = 'fitting_room' THEN 0 ELSE 1 END, code ASC
    `,
      [store.id]
    );

    const assignedZone = fittingRooms.find((z) => z.id === Number(cfg.assignedFittingRoomZoneId)) || null;
    const frZoneIds = fittingRooms
      .filter((z) => z.zone_type === 'fitting_room' || z.id === Number(cfg.assignedFittingRoomZoneId))
      .map((z) => z.id);
    const targetZoneIds = frZoneIds.length > 0 ? frZoneIds : (assignedZone ? [assignedZone.id] : []);
    const zonePlaceholders = targetZoneIds.length > 0 ? targetZoneIds.map(() => '?').join(',') : '-1';

    const liveGarments = (
      await adb.all(
        `
      SELECT
        s.id AS session_id,
        t.epc AS tag_epc,
        s.first_detected_at AS start_time,
        s.last_detected_at AS end_time,
        s.duration_sec,
        s.outcome,
        s.is_simulated,
        p.id AS product_id,
        p.name AS product_name,
        p.sku,
        p.color,
        p.size,
        p.available_sizes,
        p.stock_status,
        p.unit_price AS price,
        p.currency,
        p.image_url,
        p.department,
        p.category_id,
        c.name AS category_name
      FROM interaction_sessions s
      JOIN rfid_tags t ON t.id = s.rfid_tag_id
      JOIN products p ON p.id = s.product_id
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE s.is_qualified = 1
        AND s.store_zone_id IN (${zonePlaceholders})
      ORDER BY s.last_detected_at DESC
      LIMIT 10
    `,
        targetZoneIds
      )
    ).map((g) => {
      const endMs = Date.parse(g.end_time);
      const isRecent = Number.isFinite(endMs) && (Date.now() - endMs) <= 10 * 60 * 1000;
      const interactionStatus =
        g.outcome === 'RETURNED'
          ? 'Returned'
          : g.outcome === 'TRIED'
            ? 'Try-on'
            : g.outcome === 'SOLD'
              ? 'Removed'
              : cfg.productInfoIntegration
                ? 'Displayed'
                : 'Detected';
      return {
        ...g,
        interactionStatus,
        isDemo: Boolean(g.is_simulated),
        isHistorical: hardwareStatus !== 'connected' || !isRecent,
        availableSizesList: String(g.available_sizes || g.size || 'S, M, L')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        availableColorsList: [g.color, 'Midnight Black', 'Ivory White', 'Slate Blue']
          .filter((v, i, a) => v && a.indexOf(v) === i),
      };
    });

    const recentActive = hardwareStatus === 'connected'
      ? liveGarments.filter((g) => !g.isHistorical)
      : [];
    const isOccupied = hardwareStatus === 'connected' && recentActive.length > 0;
    const displayGarments = isOccupied ? recentActive : liveGarments.slice(0, 6);

    // Preview product: most recent tried product or top catalog product
    const previewProductRow =
      (liveGarments[0]?.product_id
        ? await adb.get(
            `
            SELECT p.*, c.name AS category_name
            FROM products p
            LEFT JOIN product_categories c ON c.id = p.category_id
            WHERE p.id = ? AND p.deleted_at IS NULL
          `,
            [liveGarments[0].product_id]
          )
        : null) ||
      (await adb.get(`
        SELECT p.*, c.name AS category_name
        FROM products p
        LEFT JOIN product_categories c ON c.id = p.category_id
        WHERE p.deleted_at IS NULL AND p.is_active = 1
        ORDER BY p.id ASC LIMIT 1
      `));

    const relatedSuggestions = previewProductRow
      ? await adb.all(
          `
          SELECT p.id, p.name, p.sku, p.unit_price AS price, p.currency, p.color, p.size, p.available_sizes, p.stock_status, p.image_url, c.name AS category_name
          FROM products p
          LEFT JOIN product_categories c ON c.id = p.category_id
          WHERE p.deleted_at IS NULL AND p.is_active = 1 AND p.id != ?
            AND (p.category_id = ? OR p.department = ?)
          ORDER BY CASE WHEN p.category_id = ? THEN 0 ELSE 1 END, p.id ASC
          LIMIT 4
        `,
          [previewProductRow.id, previewProductRow.category_id, previewProductRow.department, previewProductRow.category_id]
        )
      : [];

    // Fitting room analytics
    const analyticsSummary = await adb.get(
      `
      SELECT
        COUNT(*) AS total_sessions,
        COUNT(DISTINCT s.rfid_tag_id) AS total_garments_tried,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_after_try_on,
        SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS unpurchased_try_ons,
        ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM interaction_sessions s
      WHERE s.is_qualified = 1 AND (s.store_zone_id IN (${zonePlaceholders}) OR s.outcome = 'TRIED')
    `,
      targetZoneIds
    );

    const mostTriedProducts = (
      await adb.all(
        `
      SELECT
        p.id,
        p.name,
        p.sku,
        p.image_url,
        c.name AS category_name,
        COUNT(s.id) AS try_count,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_count
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE s.is_qualified = 1 AND (s.store_zone_id IN (${zonePlaceholders}) OR s.outcome = 'TRIED')
      GROUP BY p.id, c.name
      ORDER BY try_count DESC
      LIMIT 5
    `,
        targetZoneIds
      )
    ).map((r) => ({ ...r, try_count: Number(r.try_count || 0), sold_count: Number(r.sold_count || 0) }));

    const categoryEngagement = (
      await adb.all(
        `
      SELECT
        c.id,
        c.name AS category_name,
        COUNT(s.id) AS try_count,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_count
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE s.is_qualified = 1 AND (s.store_zone_id IN (${zonePlaceholders}) OR s.outcome = 'TRIED')
      GROUP BY c.id, c.name
      ORDER BY try_count DESC
      LIMIT 6
    `,
        targetZoneIds
      )
    ).map((r) => ({ ...r, try_count: Number(r.try_count || 0), sold_count: Number(r.sold_count || 0) }));

    const dailyTrends = (
      await adb.all(
        `
      SELECT
        substr(s.first_detected_at, 1, 10) AS date_bucket,
        COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE s.is_qualified = 1 AND (s.store_zone_id IN (${zonePlaceholders}) OR s.outcome = 'TRIED')
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY date_bucket ASC
      LIMIT 30
    `,
        targetZoneIds
      )
    ).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const hourBucketExpr =
      adb.dialect === 'postgres'
        ? "TO_CHAR(s.first_detected_at::timestamptz, 'HH24:00')"
        : "strftime('%H:00', s.first_detected_at)";
    const occupancyTrends = (
      await adb.all(
        `
      SELECT
        ${hourBucketExpr} AS hour_bucket,
        COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE s.is_qualified = 1 AND (s.store_zone_id IN (${zonePlaceholders}) OR s.outcome = 'TRIED')
      GROUP BY hour_bucket
      ORDER BY hour_bucket ASC
    `,
        targetZoneIds
      )
    ).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const totalSessions = Number(analyticsSummary?.total_sessions || 0);
    const soldAfterTryOn = Number(analyticsSummary?.sold_after_try_on || 0);
    const hasReliablePosMatch = cfg.posIntegration && totalSessions > 0 && soldAfterTryOn > 0;
    const conversionRatePct = hasReliablePosMatch
      ? Number(((soldAfterTryOn / totalSessions) * 100).toFixed(1))
      : null;

    const availableReaders = await adb.all(`
      SELECT id, reader_code, name, model, ip_address, status, is_live_hardware
      FROM rfid_readers
      WHERE deleted_at IS NULL
      ORDER BY reader_code ASC
    `);

    // Variant colors/sizes for preview garment from Phase A product_variants if present
    let previewVariantSizes = [];
    let previewVariantColors = [];
    if (previewProductRow) {
      const varRows = await adb.all(`SELECT DISTINCT size, color FROM product_variants WHERE product_id = ?`, [
        previewProductRow.id,
      ]);
      previewVariantSizes = varRows.map((v) => v.size).filter(Boolean);
      previewVariantColors = varRows.map((v) => v.color).filter(Boolean);
    }

    const jsonZoneExpr =
      adb.dialect === 'postgres'
        ? "(r.config_json::jsonb ->> 'assignedZoneLabel')"
        : "json_extract(r.config_json, '$.assignedZoneLabel')";
    const mirrorUnits = (
      await adb.all(`
      SELECT
        ms.mirror_code,
        COALESCE(
          (SELECT ${jsonZoneExpr} FROM rfid_readers r WHERE r.reader_code = ms.mirror_code AND r.deleted_at IS NULL LIMIT 1),
          MAX(ms.zone_label)
        ) AS zone_label,
        COUNT(DISTINCT ms.id) AS total_sessions,
        COUNT(DISTINCT ms.rfid_tag_id) AS unique_garments,
        ${round1('COALESCE(AVG(ms.duration_sec), 0)')} AS avg_duration_sec,
        MAX(ms.session_end) AS last_session_at,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = ms.mirror_code) AS total_events
      FROM mirror_sessions ms
      GROUP BY ms.mirror_code
      ORDER BY ms.mirror_code ASC
    `)
    ).map((u) => ({
      ...u,
      total_sessions: Number(u.total_sessions || 0),
      unique_garments: Number(u.unique_garments || 0),
      avg_duration_sec: Number(u.avg_duration_sec || 0),
      total_events: Number(u.total_events || 0),
    }));

    const primaryInteractions = (
      await adb.all(`
      SELECT primary_interaction AS label, COUNT(*) AS sessions
      FROM mirror_sessions
      GROUP BY primary_interaction
      ORDER BY sessions DESC
    `)
    ).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const mirrorOutcomes = (
      await adb.all(`
      SELECT mirror_outcome AS label, COUNT(*) AS sessions
      FROM mirror_sessions
      GROUP BY mirror_outcome
      ORDER BY sessions DESC
    `)
    ).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const mirrorEventBreakdown = (
      await adb.all(`
      SELECT
        event_type,
        COUNT(*) AS total_events,
        SUM(CASE WHEN event_result = 'Success' THEN 1 ELSE 0 END) AS success_count,
        SUM(CASE WHEN event_result != 'Success' THEN 1 ELSE 0 END) AS no_response_count
      FROM mirror_events
      GROUP BY event_type
      ORDER BY total_events DESC
    `)
    ).map((r) => ({
      ...r,
      total_events: Number(r.total_events || 0),
      success_count: Number(r.success_count || 0),
      no_response_count: Number(r.no_response_count || 0),
    }));

    const recentMirrorSessions = await adb.all(`
      SELECT
        ms.mirror_session_uid,
        ms.mirror_code,
        ms.session_start,
        ms.session_end,
        ms.duration_sec,
        ms.tag_epc,
        ms.sku,
        ms.department,
        ms.zone_label,
        ms.primary_interaction,
        ms.mirror_outcome,
        ms.data_source_label,
        p.name AS product_name
      FROM mirror_sessions ms
      LEFT JOIN products p ON p.id = ms.product_id
      ORDER BY ms.session_end DESC
      LIMIT 12
    `);

    const simPosRow = await adb.get(
      `
      SELECT COUNT(*) AS cnt FROM interaction_sessions s
      JOIN pos_transactions pt ON pt.id = s.pos_transaction_id
      WHERE s.is_qualified = 1 AND s.outcome = 'SOLD' AND pt.is_simulated = 1
        AND (s.store_zone_id IN (${zonePlaceholders}) OR s.rule_version = 'phase_b_mirror_v1')
    `,
      targetZoneIds
    );
    const simulatedPosMatched = Number(simPosRow?.cnt || 0);

    return {
      deviceInfo: {
        deviceName: cfg.deviceName,
        deviceId: cfg.deviceId,
        assignedFittingRoom: assignedZone ? `${assignedZone.code} — ${assignedZone.name}` : 'Unassigned',
        rfidReaderCode: smReader?.reader_code || cfg.rfidReaderCode || 'Not linked',
        readerModel: smReader?.model || 'Not assigned',
        ipAddress: cfg.ipAddress || smReader?.ip_address || null,
        lastHeartbeat: smReader?.last_heartbeat_at || null,
        lastSuccessfulComm: smReader?.last_event_at || smReader?.last_heartbeat_at || null,
        softwareVersion: cfg.softwareVersion || null,
      },
      statuses: {
        rfidHardware: hardwareStatus,
        network: networkStatus,
        smartMirrorDisplay: displayStatus,
      },
      liveActivity: {
        occupancyState: hardwareStatus !== 'connected' ? 'disconnected' : isOccupied ? 'occupied' : 'vacant',
        garmentsDetectedCount: displayGarments.length,
        garments: displayGarments,
        timeline: [
          { step: 1, label: 'Garment detected', status: displayGarments.length > 0 ? 'completed' : 'standby', timestamp: displayGarments[0]?.start_time || null },
          { step: 2, label: 'Product identified', status: displayGarments.length > 0 ? 'completed' : 'standby', timestamp: displayGarments[0]?.start_time || null },
          { step: 3, label: 'Product displayed on smart mirror', status: cfg.productInfoIntegration && displayGarments.length > 0 ? 'completed' : 'standby', timestamp: displayGarments[0]?.start_time || null },
          { step: 4, label: 'Customer requests another size or colour', status: (cfg.sizeRequestEnabled || cfg.colorRequestEnabled) ? 'ready' : 'disabled', timestamp: null },
          { step: 5, label: 'Garment removed or returned', status: displayGarments.some((g) => g.interactionStatus === 'Returned' || g.interactionStatus === 'Removed') ? 'completed' : 'pending', timestamp: displayGarments[0]?.end_time || null },
          { step: 6, label: 'POS purchase correlation, when available', status: cfg.posIntegration ? (hasReliablePosMatch ? 'matched' : 'awaiting_pos') : 'disabled', timestamp: null },
        ],
      },
      mirrorPreview: {
        product: previewProductRow
          ? {
            id: previewProductRow.id,
            name: previewProductRow.name,
            sku: previewProductRow.sku,
            imageUrl: previewProductRow.image_url,
            price: previewProductRow.unit_price ?? previewProductRow.price ?? null,
            currency: previewProductRow.currency || 'USD',
            stockStatus: previewProductRow.stock_status || 'in_stock',
            categoryName: previewProductRow.category_name,
            currentSize: previewProductRow.size,
            availableSizes: previewVariantSizes.length > 0
              ? previewVariantSizes
              : String(previewProductRow.available_sizes || previewProductRow.size || 'S, M, L')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            currentColor: previewProductRow.color,
            availableColors: previewVariantColors.length > 0
              ? previewVariantColors
              : [previewProductRow.color, 'Midnight Black', 'Ivory White', 'Slate Blue']
                .filter((v, i, a) => v && a.indexOf(v) === i),
          }
          : null,
        relatedSuggestions,
        capabilities: {
          sizeRequestEnabled: cfg.sizeRequestEnabled,
          colorRequestEnabled: cfg.colorRequestEnabled,
          outfitSharingEnabled: cfg.outfitSharingEnabled,
          inventoryIntegration: cfg.inventoryIntegration,
        },
      },
      analytics: {
        totalSessions,
        totalGarmentsTried: analyticsSummary?.total_garments_tried || 0,
        avgDurationSec: analyticsSummary?.avg_duration_sec || 0,
        soldAfterTryOn,
        mostTriedProducts,
        categoryEngagement,
        dailyTrends,
        tryOnToPurchaseConversionPct: conversionRatePct,
        conversionAvailable: hasReliablePosMatch,
        isSimulatedConversion: simulatedPosMatched > 0,
        conversionNote: !cfg.posIntegration
          ? 'POS integration is disabled in Smart Mirror configuration.'
          : hasReliablePosMatch
            ? simulatedPosMatched > 0
              ? `Based on ${soldAfterTryOn} POS-matched try-on sessions out of ${totalSessions} total (includes SIMULATED_POS synthetic sales records).`
              : `Based on ${soldAfterTryOn} POS-matched try-on sessions out of ${totalSessions} total.`
            : 'Insufficient reliable POS-matched try-on transactions in current window.',
        unpurchasedTryOns: analyticsSummary?.unpurchased_try_ons || 0,
        occupancyTrends,
        mirrorTelemetry: {
          dataStatus: 'SYNTHETIC',
          units: mirrorUnits,
          primaryInteractions,
          mirrorOutcomes,
          eventBreakdown: mirrorEventBreakdown,
          recentSessions: recentMirrorSessions,
        },
      },
      configuration: cfg,
      fittingRooms,
      availableReaders,
    };
  }

  async function saveSmartMirrorConfig(payload = {}) {
    const current = await getSmartMirrorConfig();
    const next = {
      ...current,
      deviceName: String(payload.deviceName || current.deviceName).trim(),
      deviceId: String(payload.deviceId || current.deviceId).trim(),
      assignedFittingRoomZoneId: payload.assignedFittingRoomZoneId ? Number(payload.assignedFittingRoomZoneId) : null,
      rfidReaderCode: String(payload.rfidReaderCode ?? current.rfidReaderCode).trim(),
      softwareVersion: String(payload.softwareVersion ?? current.softwareVersion).trim(),
      ipAddress: String(payload.ipAddress ?? current.ipAddress).trim(),
      networkProtocol: ['http', 'mqtt', 'websocket'].includes(payload.networkProtocol) ? payload.networkProtocol : current.networkProtocol,
      networkPort: Math.min(65535, Math.max(1, Number(payload.networkPort ?? current.networkPort))),
      displayBrightness: Math.min(100, Math.max(10, Number(payload.displayBrightness ?? current.displayBrightness))),
      displayTimeoutSec: Math.min(600, Math.max(10, Number(payload.displayTimeoutSec ?? current.displayTimeoutSec))),
      displayEnabled: payload.displayEnabled !== undefined ? Boolean(payload.displayEnabled) : current.displayEnabled,
      productInfoIntegration: payload.productInfoIntegration !== undefined ? Boolean(payload.productInfoIntegration) : current.productInfoIntegration,
      inventoryIntegration: payload.inventoryIntegration !== undefined ? Boolean(payload.inventoryIntegration) : current.inventoryIntegration,
      posIntegration: payload.posIntegration !== undefined ? Boolean(payload.posIntegration) : current.posIntegration,
      outfitSharingEnabled: payload.outfitSharingEnabled !== undefined ? Boolean(payload.outfitSharingEnabled) : current.outfitSharingEnabled,
      sizeRequestEnabled: payload.sizeRequestEnabled !== undefined ? Boolean(payload.sizeRequestEnabled) : current.sizeRequestEnabled,
      colorRequestEnabled: payload.colorRequestEnabled !== undefined ? Boolean(payload.colorRequestEnabled) : current.colorRequestEnabled,
    };

    await adb.run(
      `
      INSERT INTO system_settings (setting_key, setting_value, value_type, category, description)
      VALUES ('smart_mirror_config', ?, 'json', 'rfid', 'RFID Smart Mirror fitting-room configuration')
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = ?
    `,
      [JSON.stringify(next), new Date().toISOString()]
    );

    return getSmartMirrorDetail();
  }

  async function testSmartMirrorConnection() {
    const cfg = await getSmartMirrorConfig();
    const smReader = await getSmartMirrorReader(cfg);
    const rfidHardware = mapHardwareStatus(smReader);
    const network = cfg.displayEnabled ? (smReader ? mapNetworkStatus(smReader) : 'disconnected') : 'maintenance';
    const smartMirrorDisplay = !cfg.displayEnabled
      ? 'maintenance'
      : rfidHardware === 'connected'
        ? 'connected'
        : network === 'warning'
          ? 'warning'
          : 'disconnected';

    const ok = rfidHardware === 'connected' && smartMirrorDisplay === 'connected';
    const message = ok
      ? `Smart Mirror (${cfg.deviceId}) RFID reader and display are connected.`
      : !cfg.displayEnabled
        ? 'Smart Mirror display is currently in Maintenance mode.'
        : 'Smart Mirror fitting-room RFID hardware is not currently connected.';

    return {
      ok,
      checkedAt: new Date().toISOString(),
      message,
      statuses: {
        rfidHardware,
        network,
        smartMirrorDisplay,
      },
    };
  }

  return {
    getDevicesOverview,
    getZxOhDetail,
    saveZxOhConfig,
    testZxOhConnection,
    getSmartMirrorDetail,
    saveSmartMirrorConfig,
    testSmartMirrorConnection,
  };
}
