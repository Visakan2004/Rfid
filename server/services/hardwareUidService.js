import crypto from 'node:crypto';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

export function normalizeHardwareUid(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s:-]+/g, '');
}

export function isValidHardwareUid(uid) {
  return /^[0-9A-F]{4,32}$/.test(uid);
}

const PRODUCT_LOOKUP_SQL = `
  SELECT p.id, p.sku, p.name, p.store_id, p.default_zone_id,
         COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
         COALESCE(p.demographic_group, p.department) AS demographic_group,
         COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
         c.name AS category_name,
         COALESCE(p.size, p.dress_size) AS size,
         COALESCE(p.color, p.dress_color) AS color,
         COALESCE(NULLIF(TRIM(p.fabric), ''), NULLIF(TRIM(p.material), ''), 'Cotton Blend') AS fabric_display,
         COALESCE(NULLIF(p.selling_price_inr, 0), NULLIF(p.price_inr, 0), ROUND(p.unit_price * 84)) AS effective_price_inr,
         p.mrp_inr,
         p.stock_status,
         p.image_url,
         p.description,
         z.name AS default_zone_name
  FROM products p
  LEFT JOIN product_categories c ON c.id = p.category_id
  LEFT JOIN store_zones z ON z.id = p.default_zone_id
  WHERE p.id = ? AND p.deleted_at IS NULL
`;

export function createHardwareUidService(db, { wsService = null, logger = null } = {}) {
  const adb = ensureAsyncDb(db);
  // Active scan intents keyed by intentId; one active intent per dashboard session.
  const intentsById = new Map();
  const intentIdBySession = new Map();
  // Short-lived last result per session for HTTP polling fallback if WS reconnects.
  const lastResultBySession = new Map();
  // Short-lived idempotency cache keyed by ESP32 requestId (5 min TTL)
  const processedRequests = new Map();
  // Latest device heartbeat per deviceId
  const heartbeatsByDevice = new Map();
  const HEARTBEAT_ONLINE_TTL_MS = 90 * 1000;
  const REQUEST_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;

  function pruneExpired(nowMs = Date.now()) {
    for (const [intentId, intent] of intentsById.entries()) {
      if (intent.expiresAtMs <= nowMs) {
        intentsById.delete(intentId);
        if (intentIdBySession.get(intent.sessionId) === intentId) {
          intentIdBySession.delete(intent.sessionId);
        }
      }
    }
    for (const [sid, res] of lastResultBySession.entries()) {
      if (res.expiresAtMs <= nowMs) lastResultBySession.delete(sid);
    }
    for (const [reqId, entry] of processedRequests.entries()) {
      if (entry.expiresAtMs <= nowMs) processedRequests.delete(reqId);
    }
  }

  async function startScanIntent({ sessionId, userId, mode, productId = null, ttlSec = 60 }) {
    pruneExpired();
    if (!sessionId) throw new Error('Dashboard session is required.');
    if (!['register', 'identify'].includes(mode)) {
      throw new Error('Scan mode must be "register" or "identify".');
    }

    let targetProduct = null;
    if (mode === 'register') {
      const pid = Number(productId);
      if (!Number.isInteger(pid) || pid <= 0) {
        throw new Error('Valid productId is required for RFID registration.');
      }
      targetProduct = await adb.get(PRODUCT_LOOKUP_SQL, [pid]);
      if (!targetProduct) {
        const err = new Error('Target product not found.');
        err.status = 404;
        throw err;
      }
    }

    // Replace any previous active intent for this session
    const prevId = intentIdBySession.get(sessionId);
    if (prevId) intentsById.delete(prevId);
    lastResultBySession.delete(sessionId);

    const nowMs = Date.now();
    const clampedTtl = Math.min(180, Math.max(1, Number(ttlSec) || 60));
    const intent = {
      intentId: crypto.randomUUID(),
      sessionId,
      userId,
      mode,
      state: 'SCANNING',
      detectedUid: null,
      detectedAt: null,
      deviceId: null,
      productId: targetProduct ? targetProduct.id : null,
      productName: targetProduct ? targetProduct.name : null,
      productSku: targetProduct ? targetProduct.sku : null,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + clampedTtl * 1000,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + clampedTtl * 1000).toISOString(),
    };

    intentsById.set(intent.intentId, intent);
    intentIdBySession.set(sessionId, intent.intentId);
    logger?.info('Hardware RFID scan intent started', {
      intentId: intent.intentId,
      mode,
      productId: intent.productId,
      sessionId,
      expiresAt: intent.expiresAt,
    });
    return intent;
  }

  function cancelScanIntent({ intentId, sessionId }) {
    pruneExpired();
    const targetId = intentId || intentIdBySession.get(sessionId);
    if (!targetId) return false;
    const intent = intentsById.get(targetId);
    if (!intent || intent.sessionId !== sessionId) return false;
    intent.state = 'CANCELLED';
    intentsById.delete(targetId);
    if (intentIdBySession.get(sessionId) === targetId) {
      intentIdBySession.delete(sessionId);
    }
    recordSessionResult(sessionId, 'hardware_uid_cancelled', {
      intentId: targetId,
      mode: intent.mode,
      state: 'CANCELLED',
      message: 'RFID scan cancelled.',
    });
    return true;
  }

  function getDeviceScanCommand() {
    pruneExpired();
    let newest = null;
    for (const intent of intentsById.values()) {
      if (intent.state === 'SCANNING' && (!newest || intent.createdAtMs > newest.createdAtMs)) {
        newest = intent;
      }
    }
    if (!newest) {
      return { active: false, state: 'IDLE', intentId: null, mode: null, productId: null, expiresAt: null };
    }
    return {
      active: true,
      state: newest.state,
      intentId: newest.intentId,
      mode: newest.mode,
      productId: newest.productId,
      expiresAt: newest.expiresAt,
    };
  }

  function getActiveIntent(sessionId) {
    pruneExpired();
    const id = intentIdBySession.get(sessionId);
    const active = id ? intentsById.get(id) || null : null;
    const recentResult = lastResultBySession.get(sessionId) || null;
    return { activeIntent: active, recentResult };
  }

  function findNewestActiveIntent() {
    pruneExpired();
    let newest = null;
    for (const intent of intentsById.values()) {
      if (!newest || intent.createdAtMs > newest.createdAtMs) {
        newest = intent;
      }
    }
    return newest;
  }

  async function logScan({ uid, scanMode, deviceId, productId = null, sessionId = null, userId = null, resultStatus, message = '' }, tx = adb) {
    const scannedAt = new Date().toISOString();
    const row = await tx.get(
      `
      INSERT INTO hardware_uid_scan_logs (uid, scan_mode, device_id, product_id, session_id, user_id, result_status, message, scanned_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id, scanned_at
    `,
      [uid, scanMode, deviceId, productId, sessionId, userId, resultStatus, message, scannedAt]
    );
    return row || { id: null, scanned_at: scannedAt };
  }

  function broadcastHardwareScan({
    id = null,
    uid,
    deviceId,
    scanMode,
    resultStatus,
    sessionRecorded = false,
    product = null,
    message = '',
    scannedAt = new Date().toISOString(),
  }) {
    const isRegistered = resultStatus === 'assigned' || resultStatus === 'identified';
    wsService?.broadcast('hardware_uid_scan', {
      id,
      uid,
      deviceId,
      scanMode,
      resultStatus,
      isRegistered,
      sessionRecorded,
      productId: product?.id ?? null,
      productName: product?.name ?? null,
      sku: product?.sku ?? null,
      department: product?.department ?? null,
      category: product?.category_name ?? product?.subcategory ?? null,
      message,
      scannedAt,
    });
  }

  async function ensureProductRfidTag(tx, { product, uid }) {
    const existingTag = await tx.get(
      `SELECT id, store_id, zone_id FROM rfid_tags WHERE product_id = ? AND status != 'retired' ORDER BY id ASC LIMIT 1`,
      [product.id]
    );
    if (existingTag) return existingTag;

    const storeId = Number(product.store_id) || 1;
    const zoneId = product.default_zone_id ? Number(product.default_zone_id) : null;
    const syntheticEpc = `RC522-UID-${uid}`;
    const byEpc = await tx.get(`SELECT id, store_id, zone_id FROM rfid_tags WHERE epc = ?`, [syntheticEpc]);
    if (byEpc) {
      await tx.run(
        `UPDATE rfid_tags SET product_id = ?, store_id = ?, zone_id = COALESCE(?, zone_id), status = 'assigned', sku = ? WHERE id = ?`,
        [product.id, storeId, zoneId, product.sku || '', byEpc.id]
      );
      return { id: byEpc.id, store_id: storeId, zone_id: zoneId || byEpc.zone_id };
    }

    const inserted = await tx.get(
      `
      INSERT INTO rfid_tags (epc, product_id, store_id, zone_id, status, data_source, sku)
      VALUES (?, ?, ?, ?, 'assigned', 'observed', ?)
      RETURNING id, store_id, zone_id
    `,
      [syntheticEpc, product.id, storeId, zoneId, product.sku || '']
    );
    return inserted;
  }

  async function recordHardwareInteractionSession(tx, { product, uid, nowIso }) {
    const tag = await ensureProductRfidTag(tx, { product, uid });
    const storeId = Number(product.store_id || tag?.store_id) || 1;
    const zoneId = product.default_zone_id
      ? Number(product.default_zone_id)
      : tag?.zone_id
        ? Number(tag.zone_id)
        : null;
    const sessionCode = `HW-SESS-${uid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    const row = await tx.get(
      `
      INSERT INTO interaction_sessions (
        session_code, rfid_tag_id, product_id, store_id, store_zone_id,
        first_detected_at, last_detected_at, last_successful_detection_at,
        duration_sec, detection_count, classification, status,
        is_simulated, is_qualified, pipeline, data_source, data_source_label, sku
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 'short', 'closed', 0, 1, 'physical', 'observed', 'LIVE HARDWARE', ?)
      RETURNING id
    `,
      [sessionCode, tag.id, product.id, storeId, zoneId, nowIso, nowIso, nowIso, product.sku || '']
    );
    return row?.id ?? null;
  }

  function recordSessionResult(sessionId, eventType, payload) {
    if (!sessionId) return;
    lastResultBySession.set(sessionId, {
      eventType,
      payload,
      expiresAtMs: Date.now() + 60 * 1000,
    });
    wsService?.sendToSession(sessionId, eventType, payload);
  }

  async function processHardwareUidScan({ uid: rawUid, deviceId = 'ESP32-RC522-01', trigger = 'button', requestId = null, intentId = null }) {
    pruneExpired();
    const cleanRequestId = requestId ? String(requestId).trim().slice(0, 128) : '';
    if (cleanRequestId && processedRequests.has(cleanRequestId)) {
      const cached = processedRequests.get(cleanRequestId);
      return { ...cached.result, deduplicated: true };
    }

    const uid = normalizeHardwareUid(rawUid);
    const cleanDevice = String(deviceId || 'ESP32-RC522-01').trim().slice(0, 64) || 'ESP32-RC522-01';
    if (!isValidHardwareUid(uid)) {
      return {
        ok: false,
        status: 'invalid_uid',
        code: 'INVALID_UID',
        message: 'RFID UID must be 4 to 32 hexadecimal characters.',
      };
    }

    const cacheResult = (resObj) => {
      if (cleanRequestId) {
        processedRequests.set(cleanRequestId, {
          result: resObj,
          expiresAtMs: Date.now() + REQUEST_IDEMPOTENCY_TTL_MS,
        });
      }
      return resObj;
    };

    const requestedIntent = intentId ? intentsById.get(String(intentId).trim()) || null : findNewestActiveIntent();
    if (!requestedIntent || requestedIntent.state !== 'SCANNING') {
      const noIntentMsg = 'No active scan session. Click Scan RFID Tag from the dashboard first.';
      await logScan({
        uid,
        scanMode: 'unsolicited',
        deviceId: cleanDevice,
        resultStatus: 'rejected_no_intent',
        message: noIntentMsg,
      });
      return cacheResult({
        ok: false,
        status: 'no_active_intent',
        code: 'NO_ACTIVE_SCAN_INTENT',
        uid,
        message: noIntentMsg,
      });
    }

    const activeIntent = requestedIntent;
    logger?.info('Hardware RFID UID scan received', {
      uid,
      deviceId: cleanDevice,
      trigger,
      intentId: activeIntent.intentId,
      activeIntentMode: activeIntent.mode,
      activeIntentProductId: activeIntent.productId,
    });

    // Case 1: Active Registration Intent -> Detect UID & await administrator confirmation (NO session created!)
    if (activeIntent.mode === 'register') {
      const existingMapping = await adb.get(
        `
        SELECT h.id, h.uid, h.product_id, h.status, p.name AS product_name, p.sku AS product_sku, p.deleted_at
        FROM hardware_rfid_uids h
        LEFT JOIN products p ON p.id = h.product_id
        WHERE h.uid = ?
      `,
        [uid]
      );

      if (
        existingMapping &&
        existingMapping.status === 'assigned' &&
        existingMapping.deleted_at === null &&
        Number(existingMapping.product_id) !== Number(activeIntent.productId)
      ) {
        const msg = `RFID tag UID ${uid} is already assigned to "${existingMapping.product_name}" (${existingMapping.product_sku}).`;
        const conflictLog = await logScan({
          uid,
          scanMode: 'register',
          deviceId: cleanDevice,
          productId: existingMapping.product_id,
          sessionId: activeIntent.sessionId,
          userId: activeIntent.userId,
          resultStatus: 'conflict',
          message: msg,
        });
        broadcastHardwareScan({
          id: conflictLog.id,
          uid,
          deviceId: cleanDevice,
          scanMode: 'register',
          resultStatus: 'conflict',
          sessionRecorded: false,
          product: { id: existingMapping.product_id, name: existingMapping.product_name, sku: existingMapping.product_sku },
          message: msg,
          scannedAt: conflictLog.scanned_at,
        });
        activeIntent.state = 'COMPLETED';
        intentsById.delete(activeIntent.intentId);
        if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
          intentIdBySession.delete(activeIntent.sessionId);
        }
        recordSessionResult(activeIntent.sessionId, 'hardware_uid_scan_error', {
          intentId: activeIntent.intentId,
          mode: 'register',
          uid,
          code: 'UID_ALREADY_ASSIGNED',
          message: msg,
        });
        return cacheResult({
          ok: false,
          mode: 'register',
          status: 'conflict',
          code: 'UID_ALREADY_ASSIGNED',
          uid,
          message: msg,
        });
      }

      const product = await adb.get(PRODUCT_LOOKUP_SQL, [activeIntent.productId]);
      if (!product) {
        intentsById.delete(activeIntent.intentId);
        intentIdBySession.delete(activeIntent.sessionId);
        return { ok: false, mode: 'register', status: 'error', code: 'PRODUCT_NOT_FOUND', message: 'Target product no longer exists.' };
      }

      const nowIso = new Date().toISOString();
      activeIntent.state = 'CONFIRMATION_PENDING';
      activeIntent.detectedUid = uid;
      activeIntent.detectedAt = nowIso;
      activeIntent.deviceId = cleanDevice;
      // Extend confirmation window cleanly
      activeIntent.expiresAtMs = Math.max(activeIntent.expiresAtMs, Date.now() + 120 * 1000);
      activeIntent.expiresAt = new Date(activeIntent.expiresAtMs).toISOString();

      const detectedLog = await logScan({
        uid,
        scanMode: 'register',
        deviceId: cleanDevice,
        productId: product.id,
        sessionId: activeIntent.sessionId,
        userId: activeIntent.userId,
        resultStatus: 'detected',
        message: `Detected UID ${uid} for assignment to ${product.name} (${product.sku})`,
      });

      const payload = {
        intentId: activeIntent.intentId,
        mode: 'register',
        state: 'CONFIRMATION_PENDING',
        uid,
        deviceId: cleanDevice,
        product,
      };
      recordSessionResult(activeIntent.sessionId, 'hardware_uid_detected', payload);
      broadcastHardwareScan({
        id: detectedLog.id,
        uid,
        deviceId: cleanDevice,
        scanMode: 'register',
        resultStatus: 'detected',
        sessionRecorded: false,
        product,
        message: `Detected UID ${uid} for assignment`,
        scannedAt: detectedLog.scanned_at,
      });

      return cacheResult({
        ok: true,
        mode: 'register',
        state: 'CONFIRMATION_PENDING',
        status: 'confirmation_pending',
        intentId: activeIntent.intentId,
        uid,
        sessionRecorded: false,
        product,
      });
    }

    // Case 2: Active Identification / Product Interaction Intent
    const scanMode = 'identify';
    const mapped = await adb.get(
      `
      SELECT h.id AS mapping_id, h.uid, h.product_id, h.assigned_at, h.reader_device_id
      FROM hardware_rfid_uids h
      JOIN products p ON p.id = h.product_id
      WHERE h.uid = ? AND h.status = 'assigned' AND p.deleted_at IS NULL
    `,
      [uid]
    );

    const product = mapped ? await adb.get(PRODUCT_LOOKUP_SQL, [mapped.product_id]) : null;

    if (mapped && product) {
      const nowIso = new Date().toISOString();
      let idLog = { id: null, scanned_at: nowIso };
      let sessionId = null;

      await adb.transaction(async (tx) => {
        await tx.run(`UPDATE hardware_rfid_uids SET last_scanned_at = ? WHERE id = ?`, [
          nowIso,
          mapped.mapping_id,
        ]);

        sessionId = await recordHardwareInteractionSession(tx, { product, uid, nowIso });

        idLog = await logScan(
          {
            uid,
            scanMode,
            deviceId: cleanDevice,
            productId: product.id,
            sessionId: activeIntent?.sessionId ?? null,
            userId: activeIntent?.userId ?? null,
            resultStatus: 'identified',
            message: `Identified ${product.name} (${product.sku})`,
          },
          tx
        );
      });

      broadcastHardwareScan({
        id: idLog.id,
        uid,
        deviceId: cleanDevice,
        scanMode,
        resultStatus: 'identified',
        sessionRecorded: Boolean(sessionId),
        product,
        message: `Identified ${product.name} (${product.sku})`,
        scannedAt: idLog.scanned_at,
      });

      activeIntent.state = 'COMPLETED';
      intentsById.delete(activeIntent.intentId);
      if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
        intentIdBySession.delete(activeIntent.sessionId);
      }
      recordSessionResult(activeIntent.sessionId, 'hardware_uid_identified', {
        intentId: activeIntent.intentId,
        mode: 'identify',
        state: 'COMPLETED',
        uid,
        deviceId: cleanDevice,
        sessionId,
        product: { ...product, hardware_uid: uid, hardware_uid_assigned_at: mapped.assigned_at },
      });

      return cacheResult({
        ok: true,
        mode: scanMode,
        state: 'COMPLETED',
        found: true,
        status: 'identified',
        sessionRecorded: Boolean(sessionId),
        sessionId,
        uid,
        product: { ...product, hardware_uid: uid },
      });
    }

    const notFoundMsg = `No product registered to RFID UID ${uid}.`;
    const nfLog = await logScan({
      uid,
      scanMode,
      deviceId: cleanDevice,
      sessionId: activeIntent.sessionId,
      userId: activeIntent.userId,
      resultStatus: 'not_found',
      message: notFoundMsg,
    });
    broadcastHardwareScan({
      id: nfLog.id,
      uid,
      deviceId: cleanDevice,
      scanMode,
      resultStatus: 'not_found',
      sessionRecorded: false,
      product: null,
      message: notFoundMsg,
      scannedAt: nfLog.scanned_at,
    });

    activeIntent.state = 'COMPLETED';
    intentsById.delete(activeIntent.intentId);
    if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
      intentIdBySession.delete(activeIntent.sessionId);
    }
    recordSessionResult(activeIntent.sessionId, 'hardware_uid_not_found', {
      intentId: activeIntent.intentId,
      mode: 'identify',
      state: 'COMPLETED',
      uid,
      deviceId: cleanDevice,
      message: notFoundMsg,
    });

    return cacheResult({
      ok: false,
      mode: scanMode,
      state: 'COMPLETED',
      found: false,
      status: 'not_found',
      code: 'UID_NOT_FOUND',
      uid,
      message: notFoundMsg,
    });
  }

  async function confirmHardwareAssignment({ intentId = null, productId, uid: rawUid, sessionId, userId }) {
    pruneExpired();
    const uid = normalizeHardwareUid(rawUid);
    if (!isValidHardwareUid(uid)) {
      const err = new Error('Valid RFID UID is required.');
      err.status = 400;
      throw err;
    }

    const intent = intentId ? intentsById.get(String(intentId)) || null : null;
    if (intent && intent.sessionId !== sessionId) {
      const err = new Error('Scan intent does not belong to this session.');
      err.status = 403;
      throw err;
    }

    const targetProductId = Number(productId || intent?.productId);
    const product = await adb.get(PRODUCT_LOOKUP_SQL, [targetProductId]);
    if (!product) {
      const err = new Error('Target product not found.');
      err.status = 404;
      throw err;
    }

    const cleanDevice = intent?.deviceId || 'ESP32-RC522-01';
    const nowIso = new Date().toISOString();
    let regLog = { id: null, scanned_at: nowIso };

    await adb.transaction(async (tx) => {
      const existingMapping = await tx.get(
        `
        SELECT h.id, h.uid, h.product_id, h.status, p.name AS product_name, p.sku AS product_sku, p.deleted_at
        FROM hardware_rfid_uids h
        LEFT JOIN products p ON p.id = h.product_id
        WHERE h.uid = ?
      `,
        [uid]
      );

      if (
        existingMapping &&
        existingMapping.status === 'assigned' &&
        existingMapping.deleted_at === null &&
        Number(existingMapping.product_id) !== Number(product.id)
      ) {
        const err = new Error(`RFID tag UID ${uid} is already assigned to "${existingMapping.product_name}" (${existingMapping.product_sku}).`);
        err.status = 409;
        err.code = 'UID_ALREADY_ASSIGNED';
        throw err;
      }

      await tx.run(
        `
        UPDATE hardware_rfid_uids
        SET status = 'retired', updated_at = ?
        WHERE product_id = ? AND uid != ? AND status = 'assigned'
      `,
        [nowIso, product.id, uid]
      );

      if (existingMapping) {
        await tx.run(
          `
          UPDATE hardware_rfid_uids
          SET product_id = ?,
              reader_device_id = ?,
              status = 'assigned',
              assigned_by_user_id = ?,
              assigned_at = ?,
              last_scanned_at = ?,
              updated_at = ?
          WHERE id = ?
        `,
          [product.id, cleanDevice, userId ?? null, nowIso, nowIso, nowIso, existingMapping.id]
        );
      } else {
        await tx.run(
          `
          INSERT INTO hardware_rfid_uids (
            uid, tag_technology, product_id, reader_device_id, status, assigned_by_user_id, last_scanned_at
          )
          VALUES (?, 'HF_MIFARE_UID', ?, ?, 'assigned', ?, ?)
        `,
          [uid, product.id, cleanDevice, userId ?? null, nowIso]
        );
      }

      regLog = await logScan(
        {
          uid,
          scanMode: 'register',
          deviceId: cleanDevice,
          productId: product.id,
          sessionId: sessionId ?? null,
          userId: userId ?? null,
          resultStatus: 'assigned',
          message: `Confirmed assignment of UID ${uid} to ${product.name} (${product.sku})`,
        },
        tx
      );
    });

    await recordAudit(adb, {
      actorUserId: userId ?? null,
      action: 'hardware_uid.registered',
      resourceType: 'product',
      resourceId: product.id,
      metadata: { uid, deviceId: cleanDevice, sku: product.sku, intentId: intent?.intentId || null },
    });

    if (intent) {
      intent.state = 'COMPLETED';
      intentsById.delete(intent.intentId);
      if (intentIdBySession.get(sessionId) === intent.intentId) {
        intentIdBySession.delete(sessionId);
      }
    }

    const payload = {
      intentId: intent?.intentId || null,
      mode: 'register',
      state: 'COMPLETED',
      uid,
      deviceId: cleanDevice,
      product: { ...product, hardware_uid: uid },
    };
    if (sessionId) {
      recordSessionResult(sessionId, 'hardware_uid_registered', payload);
    }
    broadcastHardwareScan({
      id: regLog.id,
      uid,
      deviceId: cleanDevice,
      scanMode: 'register',
      resultStatus: 'assigned',
      sessionRecorded: false,
      product,
      message: `Assigned UID ${uid} to ${product.name} (${product.sku})`,
      scannedAt: regLog.scanned_at,
    });

    return { ok: true, mode: 'register', state: 'COMPLETED', status: 'assigned', uid, sessionRecorded: false, product: payload.product };
  }

  async function unassignProductUid({ productId, actorUserId = null }) {
    const pid = Number(productId);
    const res = await adb.run(
      `
      UPDATE hardware_rfid_uids
      SET status = 'retired', updated_at = ?
      WHERE product_id = ? AND status = 'assigned'
    `,
      [new Date().toISOString(), pid]
    );

    if (res.changes > 0) {
      await recordAudit(adb, {
        actorUserId,
        action: 'hardware_uid.unassigned',
        resourceType: 'product',
        resourceId: pid,
        metadata: { retiredCount: res.changes },
      });
    }
    return res.changes;
  }

  async function getLiveHardwareFeed({ limit = 20 } = {}) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [summaryRow, assignedRow, recentRows] = await Promise.all([
      adb.get(`
        SELECT
          COUNT(*) AS total_scans,
          SUM(CASE WHEN result_status IN ('assigned', 'identified') THEN 1 ELSE 0 END) AS registered_scans,
          SUM(CASE WHEN result_status = 'not_found' THEN 1 ELSE 0 END) AS unregistered_scans,
          MAX(scanned_at) AS last_scan_at,
          MAX(CASE WHEN result_status IN ('assigned', 'identified') THEN scanned_at ELSE NULL END) AS last_successful_scan_at,
          MAX(device_id) AS last_device_id
        FROM hardware_uid_scan_logs
      `),
      adb.get(`
        SELECT COUNT(*) AS assigned_tags
        FROM hardware_rfid_uids h
        JOIN products p ON p.id = h.product_id
        WHERE h.status = 'assigned' AND p.deleted_at IS NULL
      `),
      adb.all(
        `
        SELECT
          l.id, l.uid, l.scan_mode, l.device_id, l.product_id, l.result_status, l.message, l.scanned_at,
          p.name AS product_name, p.sku AS sku, p.department AS department, c.name AS category_name
        FROM hardware_uid_scan_logs l
        LEFT JOIN products p ON p.id = l.product_id AND p.deleted_at IS NULL
        LEFT JOIN product_categories c ON c.id = p.category_id
        ORDER BY l.id DESC
        LIMIT ?
      `,
        [safeLimit]
      ),
    ]);

    const lastScanAt = summaryRow?.last_scan_at || null;
    const lastSuccessAt = summaryRow?.last_successful_scan_at || null;
    const deviceId = summaryRow?.last_device_id || 'ESP32-RC522-01';
    const hb = heartbeatsByDevice.get(deviceId) || Array.from(heartbeatsByDevice.values())[0] || null;
    const lastHeartbeatAt = hb?.lastHeartbeatAt || null;
    const nowMs = Date.now();
    const heartbeatActive = Boolean(lastHeartbeatAt && nowMs - Date.parse(lastHeartbeatAt) <= HEARTBEAT_ONLINE_TTL_MS);
    const recentScanActive = Boolean(lastScanAt && nowMs - Date.parse(lastScanAt) <= HEARTBEAT_ONLINE_TTL_MS);
    const isOnline = heartbeatActive || recentScanActive;

    return {
      device: {
        name: 'ESP32 + RC522',
        deviceId: hb?.deviceId || deviceId,
        status: isOnline ? 'Online' : 'Offline',
        isOnline,
        heartbeatActive,
        rc522Connected: hb ? Boolean(hb.rc522Connected) : isOnline,
        rssi: hb?.rssi ?? null,
        lastHeartbeatAt,
        lastScanAt,
        lastSuccessfulScanAt: lastSuccessAt,
      },
      summary: {
        totalScans: Number(summaryRow?.total_scans || 0),
        registeredScans: Number(summaryRow?.registered_scans || 0),
        unregisteredScans: Number(summaryRow?.unregistered_scans || 0),
        assignedTagsCount: Number(assignedRow?.assigned_tags || 0),
      },
      recentScans: recentRows.map((row) => ({
        id: row.id,
        uid: row.uid,
        deviceId: row.device_id || 'ESP32-RC522-01',
        scanMode: row.scan_mode,
        resultStatus: row.result_status,
        isRegistered: row.result_status === 'assigned' || row.result_status === 'identified',
        productId: row.product_id ?? null,
        productName: row.product_name || null,
        sku: row.sku || null,
        department: row.department || null,
        category: row.category_name || null,
        message: row.message || '',
        scannedAt: row.scanned_at,
      })),
    };
  }

  function recordHeartbeat({ deviceId = 'ESP32-RC522-01', rc522Connected = true, rssi = null } = {}) {
    const cleanDevice = String(deviceId || 'ESP32-RC522-01').trim().slice(0, 64) || 'ESP32-RC522-01';
    const nowIso = new Date().toISOString();
    const entry = {
      deviceId: cleanDevice,
      rc522Connected: Boolean(rc522Connected),
      rssi: rssi !== null && rssi !== undefined && Number.isFinite(Number(rssi)) ? Number(rssi) : null,
      lastHeartbeatAt: nowIso,
    };
    heartbeatsByDevice.set(cleanDevice, entry);
    wsService?.broadcast('hardware_uid_heartbeat', {
      ...entry,
      status: entry.rc522Connected ? 'Online' : 'Offline',
      isOnline: true,
    });
    return entry;
  }

  return {
    startScanIntent,
    cancelScanIntent,
    getActiveIntent,
    getDeviceScanCommand,
    processHardwareUidScan,
    confirmHardwareAssignment,
    unassignProductUid,
    getLiveHardwareFeed,
    recordHeartbeat,
  };
}
