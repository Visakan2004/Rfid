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
  SELECT p.id, p.sku, p.name,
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
    const clampedTtl = Math.min(180, Math.max(10, Number(ttlSec) || 60));
    const intent = {
      intentId: crypto.randomUUID(),
      sessionId,
      userId,
      mode,
      productId: targetProduct ? targetProduct.id : null,
      productName: targetProduct ? targetProduct.name : null,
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
    intentsById.delete(targetId);
    if (intentIdBySession.get(sessionId) === targetId) {
      intentIdBySession.delete(sessionId);
    }
    return true;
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
    await tx.run(
      `
      INSERT INTO hardware_uid_scan_logs (uid, scan_mode, device_id, product_id, session_id, user_id, result_status, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
      [uid, scanMode, deviceId, productId, sessionId, userId, resultStatus, message]
    );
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

  async function processHardwareUidScan({ uid: rawUid, deviceId = 'ESP32-RC522-01', trigger = 'button' }) {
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

    const activeIntent = findNewestActiveIntent();
    logger?.info('Hardware RFID UID scan received', {
      uid,
      deviceId: cleanDevice,
      trigger,
      activeIntentMode: activeIntent?.mode || null,
      activeIntentProductId: activeIntent?.productId || null,
    });

    // Case 1: Active Registration Intent
    if (activeIntent && activeIntent.mode === 'register') {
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
        await logScan({
          uid,
          scanMode: 'register',
          deviceId: cleanDevice,
          productId: existingMapping.product_id,
          sessionId: activeIntent.sessionId,
          userId: activeIntent.userId,
          resultStatus: 'conflict',
          message: msg,
        });
        recordSessionResult(activeIntent.sessionId, 'hardware_uid_scan_error', {
          intentId: activeIntent.intentId,
          mode: 'register',
          uid,
          code: 'UID_ALREADY_ASSIGNED',
          message: msg,
        });
        return {
          ok: false,
          mode: 'register',
          status: 'conflict',
          code: 'UID_ALREADY_ASSIGNED',
          uid,
          message: msg,
        };
      }

      const product = await adb.get(PRODUCT_LOOKUP_SQL, [activeIntent.productId]);
      if (!product) {
        intentsById.delete(activeIntent.intentId);
        intentIdBySession.delete(activeIntent.sessionId);
        return { ok: false, mode: 'register', status: 'error', code: 'PRODUCT_NOT_FOUND', message: 'Target product no longer exists.' };
      }

      const nowIso = new Date().toISOString();
      await adb.transaction(async (tx) => {
        // Retire any different active UID previously assigned to this same product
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
            [product.id, cleanDevice, activeIntent.userId ?? null, nowIso, nowIso, nowIso, existingMapping.id]
          );
        } else {
          await tx.run(
            `
            INSERT INTO hardware_rfid_uids (
              uid, tag_technology, product_id, reader_device_id, status, assigned_by_user_id, last_scanned_at
            )
            VALUES (?, 'HF_MIFARE_UID', ?, ?, 'assigned', ?, ?)
          `,
            [uid, product.id, cleanDevice, activeIntent.userId ?? null, nowIso]
          );
        }

        await logScan(
          {
            uid,
            scanMode: 'register',
            deviceId: cleanDevice,
            productId: product.id,
            sessionId: activeIntent.sessionId,
            userId: activeIntent.userId,
            resultStatus: 'assigned',
            message: `Registered UID ${uid} to ${product.name} (${product.sku})`,
          },
          tx
        );
      });

      await recordAudit(adb, {
        actorUserId: activeIntent.userId,
        action: 'hardware_uid.registered',
        resourceType: 'product',
        resourceId: product.id,
        metadata: { uid, deviceId: cleanDevice, sku: product.sku, trigger },
      });

      intentsById.delete(activeIntent.intentId);
      if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
        intentIdBySession.delete(activeIntent.sessionId);
      }

      const payload = {
        intentId: activeIntent.intentId,
        mode: 'register',
        uid,
        deviceId: cleanDevice,
        product: { ...product, hardware_uid: uid },
      };
      recordSessionResult(activeIntent.sessionId, 'hardware_uid_registered', payload);

      logger?.info('Hardware RC522 UID registered to product', { uid, productId: product.id, sku: product.sku });
      return { ok: true, mode: 'register', status: 'assigned', uid, product: payload.product };
    }

    // Case 2: Identification Intent or Unsolicited Lookup
    const scanMode = activeIntent?.mode === 'identify' ? 'identify' : 'unsolicited';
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
      await adb.run(`UPDATE hardware_rfid_uids SET last_scanned_at = ? WHERE id = ?`, [
        new Date().toISOString(),
        mapped.mapping_id,
      ]);

      await logScan({
        uid,
        scanMode,
        deviceId: cleanDevice,
        productId: product.id,
        sessionId: activeIntent?.sessionId ?? null,
        userId: activeIntent?.userId ?? null,
        resultStatus: 'identified',
        message: `Identified ${product.name} (${product.sku})`,
      });

      if (activeIntent) {
        intentsById.delete(activeIntent.intentId);
        if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
          intentIdBySession.delete(activeIntent.sessionId);
        }
        recordSessionResult(activeIntent.sessionId, 'hardware_uid_identified', {
          intentId: activeIntent.intentId,
          mode: 'identify',
          uid,
          deviceId: cleanDevice,
          product: { ...product, hardware_uid: uid, hardware_uid_assigned_at: mapped.assigned_at },
        });
      }

      return {
        ok: true,
        mode: scanMode,
        found: true,
        status: 'identified',
        uid,
        product: { ...product, hardware_uid: uid },
      };
    }

    const notFoundMsg = `No product registered to RFID UID ${uid}.`;
    await logScan({
      uid,
      scanMode,
      deviceId: cleanDevice,
      sessionId: activeIntent?.sessionId ?? null,
      userId: activeIntent?.userId ?? null,
      resultStatus: 'not_found',
      message: notFoundMsg,
    });

    if (activeIntent) {
      intentsById.delete(activeIntent.intentId);
      if (intentIdBySession.get(activeIntent.sessionId) === activeIntent.intentId) {
        intentIdBySession.delete(activeIntent.sessionId);
      }
      recordSessionResult(activeIntent.sessionId, 'hardware_uid_not_found', {
        intentId: activeIntent.intentId,
        mode: 'identify',
        uid,
        deviceId: cleanDevice,
        message: notFoundMsg,
      });
    }

    return {
      ok: false,
      mode: scanMode,
      found: false,
      status: 'not_found',
      code: 'UID_NOT_FOUND',
      uid,
      message: notFoundMsg,
    };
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

  return {
    startScanIntent,
    cancelScanIntent,
    getActiveIntent,
    processHardwareUidScan,
    unassignProductUid,
  };
}
