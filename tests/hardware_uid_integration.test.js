import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import { createLogger } from '../server/logger.js';
import { createHeartbeatWatchdog } from '../src/utils/heartbeatWatchdog.js';

function createMemoryEnv() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4 });

  const sentEvents = [];
  const mockWsService = {
    broadcast(type, payload) {
      sentEvents.push({ target: 'broadcast', type, payload });
    },
    sendToSession(sessionId, type, payload) {
      sentEvents.push({ target: 'session', sessionId, type, payload });
      return 1;
    },
  };

  const config = {
    rootDir: process.cwd(),
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    clientOrigin: 'http://localhost:5173',
    dbPath: ':memory:',
    uploadDir: './data/test_uploads_hw',
    sessionSecret: 'test-session-secret-32-chars-minimum-1234',
    sessionTtlHours: 12,
    rememberMeDays: 14,
    cookieSecure: false,
    loginRateLimitMax: 20,
    loginRateLimitWindowMin: 15,
    lockoutThreshold: 5,
    lockoutDurationMin: 15,
    rfidApiKey: 'test-esp32-rfid-api-key-123456',
    logLevel: 'error',
  };

  const logger = createLogger('error');
  const { app } = createApp({ db, config, logger, wsService: mockWsService });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    db,
    config,
    baseUrl,
    sentEvents,
    close: () => {
      server.close();
      db.close();
    },
  };
}

async function loginAs(baseUrl, identifier, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200);
  const rawCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookieHeader = rawCookies.map((c) => c.split(';')[0]).join('; ');
  const csrfMatch = cookieHeader.match(/rfid_csrf=([^;]+)/);
  return { cookieHeader, csrfToken: csrfMatch ? decodeURIComponent(csrfMatch[1]) : '' };
}

test('ESP32 RC522 UID registration, conflict detection, identification, and session isolation', async () => {
  const env = createMemoryEnv();
  try {
    const admin = await loginAs(env.baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const otherUser = await loginAs(env.baseUrl, 'staff@stylehub.in', 'Staff@1234');

    const me1 = await fetch(`${env.baseUrl}/api/auth/me`, { headers: { Cookie: admin.cookieHeader } });
    const me1Body = await me1.json();
    const adminSessionId = env.db.prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(me1Body.user.id).id;

    const me2 = await fetch(`${env.baseUrl}/api/auth/me`, { headers: { Cookie: otherUser.cookieHeader } });
    const me2Body = await me2.json();
    const otherSessionId = env.db.prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(me2Body.user.id).id;
    assert.notEqual(adminSessionId, otherSessionId);

    // 1. Create a new product
    const createRes = await fetch(`${env.baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({
        sku: 'SH-ESP32-TEST-01',
        name: 'ESP32 Test Linen Kurta',
        department: 'men',
        size: 'L',
        color: 'Navy',
        unit_price: 2499,
        selling_price_inr: 2499,
        mrp_inr: 2999,
        currency: 'INR',
      }),
    });
    assert.equal(createRes.status, 201);
    const { product } = await createRes.json();

    // 2. Start register scan intent from admin session
    const intentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'register', productId: product.id }),
    });
    assert.equal(intentRes.status, 201);
    const { intent } = await intentRes.json();
    assert.equal(intent.mode, 'register');
    assert.equal(intent.productId, product.id);

    const beforeUhfCount = env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_tags').get().cnt;
    const beforeEventCount = env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_events').get().cnt;

    // 3. Simulate ESP32 posting UID with X-RFID-API-Key -> transitions to CONFIRMATION_PENDING (no assignment or session yet)
    const scanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '04:A1:B2:C3', deviceId: 'ESP32-RC522-01', trigger: 'button', intentId: intent.intentId }),
    });
    assert.equal(scanRes.status, 200);
    const scanBody = await scanRes.json();
    assert.equal(scanBody.ok, true);
    assert.equal(scanBody.status, 'confirmation_pending');
    assert.equal(scanBody.state, 'CONFIRMATION_PENDING');
    assert.equal(scanBody.uid, '04A1B2C3');
    assert.equal(scanBody.product.id, product.id);
    assert.equal(scanBody.sessionRecorded, false);

    // Ensure targeted hardware_uid_detected WS event was sent ONLY to adminSessionId
    const detectedEvent = env.sentEvents.find((e) => e.type === 'hardware_uid_detected');
    assert.ok(detectedEvent);
    assert.equal(detectedEvent.target, 'session');
    assert.equal(detectedEvent.sessionId, adminSessionId);
    assert.notEqual(detectedEvent.sessionId, otherSessionId);

    // Confirm assignment via admin session
    const confirmRes = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ intentId: intent.intentId, productId: product.id, uid: '04A1B2C3' }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.equal(confirmBody.ok, true);
    assert.equal(confirmBody.status, 'assigned');
    assert.equal(confirmBody.sessionRecorded, false);

    // Ensure UHF rfid_tags and simulated rfid_events were NOT polluted
    assert.equal(env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_tags').get().cnt, beforeUhfCount);
    assert.equal(env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_events').get().cnt, beforeEventCount);

    // Ensure targeted WS event was sent ONLY to adminSessionId (not otherSessionId, not broadcast)
    const regEvent = env.sentEvents.find((e) => e.type === 'hardware_uid_registered');
    assert.ok(regEvent);
    assert.equal(regEvent.target, 'session');
    assert.equal(regEvent.sessionId, adminSessionId);
    assert.notEqual(regEvent.sessionId, otherSessionId);

    // 4. Verify product detail & list expose hardware_uid separately
    const detailRes = await fetch(`${env.baseUrl}/api/catalog/products/${product.id}`, {
      headers: { Cookie: admin.cookieHeader },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.product.hardware_uid, '04A1B2C3');

    // 5. Conflict check: trying to register same UID to another product must fail (409)
    const otherProduct = env.db.prepare('SELECT id FROM products WHERE id != ? AND deleted_at IS NULL LIMIT 1').get(product.id);
    const conflictIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'register', productId: otherProduct.id }),
    });
    assert.equal(conflictIntentRes.status, 201);

    const { intent: conflictIntent } = await conflictIntentRes.json();

    const conflictScanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '04A1B2C3', deviceId: 'ESP32-RC522-01' }),
    });
    assert.equal(conflictScanRes.status, 409);
    const conflictBody = await conflictScanRes.json();
    assert.equal(conflictBody.code, 'UID_ALREADY_ASSIGNED');

    // Cancel register intent before identify test
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent/${conflictIntent.intentId}`, {
      method: 'DELETE',
      headers: {
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
    });

    // 6. Identify flow initiated by otherUser session -> popup delivered ONLY to otherSessionId
    const idIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherUser.cookieHeader,
        'x-csrf-token': otherUser.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify' }),
    });
    assert.equal(idIntentRes.status, 201);

    const idScanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '04A1B2C3', deviceId: 'ESP32-RC522-01' }),
    });
    assert.equal(idScanRes.status, 200);
    const idScanBody = await idScanRes.json();
    assert.equal(idScanBody.found, true);
    assert.equal(idScanBody.product.sku, 'SH-ESP32-TEST-01');

    const idEvent = env.sentEvents.find((e) => e.type === 'hardware_uid_identified');
    assert.ok(idEvent);
    assert.equal(idEvent.sessionId, otherSessionId);

    // 7. Unknown UID with active identify intent returns 404
    const unknownIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherUser.cookieHeader,
        'x-csrf-token': otherUser.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify' }),
    });
    assert.equal(unknownIntentRes.status, 201);

    const unknownRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'DEADBEEF' }),
    });
    assert.equal(unknownRes.status, 404);

    // 8. Men's Casual Shirt (MEN-SHT-315) with null/empty optional fields + ESP32-RC522-01 registration
    const menCreateRes = await fetch(`${env.baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({
        sku: 'MEN-SHT-315',
        name: 'Casual Shirt',
        department: 'men',
        subcategory: 'T-shirts',
        garment_type: 'T-shirts',
        brand: 'StyleHub Studio',
        material: 'Cotton Blend',
        fabric: 'Cotton Blend',
        pattern: 'Solid',
        stock_status: 'in_stock',
        size: 'M',
        color: 'Navy',
        available_sizes: 'S, M, L, XL, XXL, XXXL',
        unit_price: 1499,
        selling_price_inr: 1499,
        price_inr: 1499,
        mrp_inr: 1790,
        currency: 'INR',
        barcode: null,
        default_zone_id: null,
        description: null,
      }),
    });
    assert.equal(menCreateRes.status, 201);
    const { product: menProduct } = await menCreateRes.json();

    const menIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'register', productId: menProduct.id }),
    });
    assert.equal(menIntentRes.status, 201);
    const { intent: menIntent } = await menIntentRes.json();

    const menScanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '135A6BC9', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: menIntent.intentId }),
    });
    assert.equal(menScanRes.status, 200);
    const menScanBody = await menScanRes.json();
    assert.equal(menScanBody.product.sku, 'MEN-SHT-315');
    assert.equal(menScanBody.uid, '135A6BC9');

    const menConfirmRes = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ intentId: menIntent.intentId, productId: menProduct.id, uid: '135A6BC9' }),
    });
    assert.equal(menConfirmRes.status, 200);

    // 9. Register & Identify D37F11C8 with ESP32-RC522-01 and trigger "auto"
    const regD3Intent = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'register', productId: menProduct.id, ttlSec: 120 }),
    });
    assert.equal(regD3Intent.status, 201);
    const { intent: d3Intent } = await regD3Intent.json();

    const regD3Scan = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'D37F11C8', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: d3Intent.intentId }),
    });
    assert.equal(regD3Scan.status, 200);
    const regD3Body = await regD3Scan.json();
    assert.equal(regD3Body.mode, 'register');
    assert.equal(regD3Body.uid, 'D37F11C8');
    assert.equal(regD3Body.product.id, menProduct.id);

    const d3ConfirmRes = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ intentId: d3Intent.intentId, productId: menProduct.id, uid: 'D37F11C8' }),
    });
    assert.equal(d3ConfirmRes.status, 200);

    const idD3Intent = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify', ttlSec: 120 }),
    });
    assert.equal(idD3Intent.status, 201);

    const idD3Scan = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'D37F11C8', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(idD3Scan.status, 200);
    const idD3Body = await idD3Scan.json();
    assert.equal(idD3Body.mode, 'identify');
    assert.equal(idD3Body.found, true);
    assert.equal(idD3Body.product.id, menProduct.id);
  } finally {
    env.close();
  }
});

test('ESP32 /api/rfid/hardware/uid-scan enforces X-RFID-API-Key and separates RC522 UIDs from UHF rfid_events', async () => {
  const env = createMemoryEnv();
  try {
    const admin = await loginAs(env.baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const prodRes = await fetch(`${env.baseUrl}/api/catalog/products?limit=1`, {
      headers: { Cookie: admin.cookieHeader },
    });
    assert.equal(prodRes.status, 200);
    const { items } = await prodRes.json();
    const product = items[0];
    assert.ok(product?.id);

    // 1. Missing API key -> 401
    const missingKeyRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(missingKeyRes.status, 401);

    // 2. Invalid API key -> 401
    const invalidKeyRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': 'wrong-api-key-value',
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(invalidKeyRes.status, 401);

    // 2b. Scan while IDLE (no active scan intent) -> 409 NO_ACTIVE_SCAN_INTENT
    const idleScanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(idleScanRes.status, 409);
    const idleScanBody = await idleScanRes.json();
    assert.equal(idleScanBody.code, 'NO_ACTIVE_SCAN_INTENT');

    // 3. Register UID with valid API key -> CONFIRMATION_PENDING -> assign-confirm -> 200
    const intentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'register', productId: product.id, ttlSec: 60 }),
    });
    assert.equal(intentRes.status, 201);
    const { intent: regIntent } = await intentRes.json();

    // Verify device-command reports active intent
    const cmdRes = await fetch(`${env.baseUrl}/api/rfid/hardware/device-command`, {
      headers: { 'X-RFID-API-Key': env.config.rfidApiKey },
    });
    assert.equal(cmdRes.status, 200);
    const cmdBody = await cmdRes.json();
    assert.equal(cmdBody.active, true);
    assert.equal(cmdBody.intentId, regIntent.intentId);

    const regRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: regIntent.intentId }),
    });
    assert.equal(regRes.status, 200);
    const regBody = await regRes.json();
    assert.equal(regBody.ok, true);
    assert.equal(regBody.mode, 'register');
    assert.equal(regBody.status, 'confirmation_pending');

    const regConfirmRes = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ intentId: regIntent.intentId, productId: product.id, uid: 'AABBCCDD' }),
    });
    assert.equal(regConfirmRes.status, 200);

    const beforeEventsCount = Number(env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_events').get().cnt);

    // 4. Valid registered UID with active identify intent -> 200 identified, without polluting rfid_events
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });

    const scanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(scanRes.status, 200);
    const scanBody = await scanRes.json();
    assert.equal(scanBody.ok, true);
    assert.equal(scanBody.found, true);
    assert.equal(scanBody.status, 'identified');
    assert.equal(scanBody.product.id, product.id);

    const afterEventsCount = Number(env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_events').get().cnt);
    assert.equal(afterEventsCount, beforeEventsCount);

    const logCount = Number(env.db.prepare("SELECT COUNT(*) AS cnt FROM hardware_uid_scan_logs WHERE uid = 'AABBCCDD'").get().cnt);
    assert.equal(logCount, 4); // rejected_no_intent + detected + assigned + identified

    // 5. Unregistered UID scan with active identify intent -> 404 + broadcast hardware_uid_scan
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });

    const unregRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '11223344', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(unregRes.status, 404);

    // 6. Live hardware feed endpoint returns summary + registered/unregistered scans
    const feedRes = await fetch(`${env.baseUrl}/api/rfid/hardware/live-feed?limit=10`, {
      headers: { Cookie: admin.cookieHeader },
    });
    assert.equal(feedRes.status, 200);
    const feed = await feedRes.json();
    assert.equal(feed.device.name, 'ESP32 + RC522');
    assert.equal(feed.device.isOnline, true);
    assert.equal(feed.summary.totalScans, 5);
    assert.equal(feed.summary.registeredScans, 2);
    assert.equal(feed.summary.unregisteredScans, 1);
    assert.equal(feed.recentScans.length, 5);

    const broadcasts = env.sentEvents.filter((e) => e.target === 'broadcast' && e.type === 'hardware_uid_scan');
    assert.equal(broadcasts.length, 4); // detected + assigned + identified + not_found

    // 7. Duplicate prevention via requestId idempotency (retry returns cached response without duplicate log/broadcast)
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'x-csrf-token': admin.csrfToken,
      },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });

    const reqId = 'ESP32-RC522-01-12345-ab';
    const firstRetryRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: reqId }),
    });
    assert.equal(firstRetryRes.status, 200);

    const secondRetryRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: reqId }),
    });
    assert.equal(secondRetryRes.status, 200);
    const secondRetryBody = await secondRetryRes.json();
    assert.equal(secondRetryBody.deduplicated, true);

    const logCountAfterRetry = Number(env.db.prepare("SELECT COUNT(*) AS cnt FROM hardware_uid_scan_logs WHERE uid = 'AABBCCDD'").get().cnt);
    assert.equal(logCountAfterRetry, 5); // 4 earlier + 1 new (retry did not duplicate)

    // 8. Invalid UID / payload -> 400
    const badUidRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'INVALID_XYZ!', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(badUidRes.status, 400);

    // 9. Device heartbeat enforces API key and updates live-feed + WS
    const badHbRes = await fetch(`${env.baseUrl}/api/rfid/hardware/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': 'wrong' },
      body: JSON.stringify({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -55 }),
    });
    assert.equal(badHbRes.status, 401);

    const hbRes = await fetch(`${env.baseUrl}/api/rfid/hardware/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -55 }),
    });
    assert.equal(hbRes.status, 200);
    const hbBody = await hbRes.json();
    assert.equal(hbBody.ok, true);
    assert.equal(hbBody.rc522Connected, true);

    const feedAfterHb = await (await fetch(`${env.baseUrl}/api/rfid/hardware/live-feed`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    assert.equal(feedAfterHb.device.heartbeatActive, true);
    assert.equal(feedAfterHb.device.rssi, -55);
    assert.ok(feedAfterHb.device.lastHeartbeatAt);

    const hbBroadcasts = env.sentEvents.filter((e) => e.target === 'broadcast' && e.type === 'hardware_uid_heartbeat');
    assert.equal(hbBroadcasts.length, 1);
  } finally {
    env.close();
  }
});

test('Automatic product session counting & Top Five Product Ranking updates across scans, retries, heartbeats, and restart', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-hw-sessions-'));
  const dbPath = path.join(tmpDir, 'hw_sessions.sqlite');
  const rfidApiKey = 'test-esp32-rfid-api-key-123456';
  const baseConfig = {
    rootDir: process.cwd(),
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    clientOrigin: 'http://localhost:5173',
    dbPath,
    uploadDir: path.join(tmpDir, 'uploads'),
    sessionSecret: 'test-session-secret-32-chars-minimum-1234',
    sessionTtlHours: 12,
    rememberMeDays: 14,
    cookieSecure: false,
    loginRateLimitMax: 50,
    loginRateLimitWindowMin: 15,
    lockoutThreshold: 5,
    lockoutDurationMin: 15,
    rfidApiKey,
    logLevel: 'error',
  };

  function bootPersistentServer() {
    const db = openDatabase(dbPath);
    runMigrations(db);
    seedDemoRetailData(db, { bcryptRounds: 4 });
    const { app } = createApp({ db, config: baseConfig, logger: createLogger('error') });
    const server = app.listen(0);
    return {
      db,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      close: () => {
        server.close();
        db.close();
      },
    };
  }

  let srv = bootPersistentServer();
  try {
    const admin = await loginAs(srv.baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const execBeforeRes = await fetch(`${srv.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: admin.cookieHeader },
    });
    assert.equal(execBeforeRes.status, 200);
    const execBefore = await execBeforeRes.json();
    const rankingBefore = execBefore.charts.productRanking;
    assert.ok(rankingBefore.length >= 2);
    const currentTop = rankingBefore[0];
    const targetProduct = rankingBefore[rankingBefore.length - 1];
    const initialSessions = Number(targetProduct.sessions || 0);

    // Register UID to targetProduct (scan + confirm -> 0 sessions created)
    const intentRes = await fetch(`${srv.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'register', productId: targetProduct.id, ttlSec: 60 }),
    });
    assert.equal(intentRes.status, 201);
    const { intent: regTargetIntent } = await intentRes.json();
    const regRes = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'reg-1', intentId: regTargetIntent.intentId }),
    });
    assert.equal(regRes.status, 200);
    const confirmTargetRes = await fetch(`${srv.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ intentId: regTargetIntent.intentId, productId: targetProduct.id, uid: 'CAFEBABE' }),
    });
    assert.equal(confirmTargetRes.status, 200);

    // Helper to start an identify intent before each genuine interaction scan
    async function startIdentify() {
      const r = await fetch(`${srv.baseUrl}/api/rfid/hardware/scan-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
        body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
      });
      assert.equal(r.status, 201);
    }

    // Test 1: Scan registered tag once -> +1 session
    await startIdentify();
    const scan1 = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'scan-1' }),
    });
    assert.equal(scan1.status, 200);
    assert.equal((await scan1.json()).sessionRecorded, true);

    let execAfter1 = await (await fetch(`${srv.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    let rowAfter1 = execAfter1.charts.productRanking.find((p) => p.id === targetProduct.id);
    assert.equal(rowAfter1.sessions, initialSessions + 1);

    // Test 2: Scan same registered tag 5 separate times -> +5 sessions
    for (let i = 2; i <= 6; i += 1) {
      await startIdentify();
      const r = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
        body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: `scan-${i}` }),
      });
      assert.equal(r.status, 200);
    }
    let execAfter6 = await (await fetch(`${srv.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    let rowAfter6 = execAfter6.charts.productRanking.find((p) => p.id === targetProduct.id);
    assert.equal(rowAfter6.sessions, initialSessions + 6);

    // Test 3: Scan unregistered tag -> no product session count changes
    await startIdentify();
    const unreg = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'DEAD9999', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'unreg-1' }),
    });
    assert.equal(unreg.status, 404);

    // Test 4: Simulate HTTP retry with same requestId -> only 1 session recorded
    await startIdentify();
    await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'retry-req-7' }),
    });
    const retryDup = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'retry-req-7' }),
    });
    assert.equal((await retryDup.json()).deduplicated, true);

    // Test 7: Heartbeat does NOT create any session
    await fetch(`${srv.baseUrl}/api/rfid/hardware/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -52 }),
    });

    // Test 5: Scan targetProduct until its sessions exceed current #1 -> moves to #1
    const neededToBeatTop = Math.max(1, Number(currentTop.sessions || 0) + 1 - (initialSessions + 7));
    for (let k = 0; k < neededToBeatTop; k += 1) {
      await startIdentify();
      const r = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
        body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: `climb-${k}` }),
      });
      assert.equal(r.status, 200);
    }

    const expectedFinalSessions = initialSessions + 7 + neededToBeatTop;
    const execTop = await (await fetch(`${srv.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    assert.equal(execTop.charts.productRanking[0].id, targetProduct.id);
    assert.equal(execTop.charts.productRanking[0].sessions, expectedFinalSessions);

    // Test 6: Restart backend -> counts persist
    srv.close();
    srv = bootPersistentServer();
    const adminAfterRestart = await loginAs(srv.baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const execRestart = await (await fetch(`${srv.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: adminAfterRestart.cookieHeader },
    })).json();
    assert.equal(execRestart.charts.productRanking[0].id, targetProduct.id);
    assert.equal(execRestart.charts.productRanking[0].sessions, expectedFinalSessions);
  } finally {
    srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Product edit/archive preserves RFID history, unassign retires UID, cancel & expired intents stop scanning', async () => {
  const env = createMemoryEnv();
  try {
    const admin = await loginAs(env.baseUrl, 'admin@stylehub.in', 'Admin@1234');

    // 1. Add product
    const createRes = await fetch(`${env.baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({
        sku: 'SH-LIFE-001',
        name: 'Lifecycle Silk Dress',
        department: 'women',
        size: 'M',
        color: 'Crimson',
        unit_price: 3999,
        selling_price_inr: 3999,
        mrp_inr: 4499,
        currency: 'INR',
      }),
    });
    assert.equal(createRes.status, 201);
    const { product } = await createRes.json();

    // 2. Register + Confirm UID
    const regIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'register', productId: product.id, ttlSec: 60 }),
    });
    const { intent: regIntent } = await regIntentRes.json();

    const detRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ uid: '99887766', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: regIntent.intentId }),
    });
    assert.equal(detRes.status, 200);
    assert.equal((await detRes.json()).status, 'confirmation_pending');

    const confRes = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ intentId: regIntent.intentId, productId: product.id, uid: '99887766' }),
    });
    assert.equal(confRes.status, 200);

    // 3. Edit product -> RFID assignment remains intact
    const editRes = await fetch(`${env.baseUrl}/api/catalog/products/${product.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ name: 'Lifecycle Silk Dress V2', color: 'Crimson' }),
    });
    assert.equal(editRes.status, 200);
    const detailAfterEdit = await (await fetch(`${env.baseUrl}/api/catalog/products/${product.id}`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    assert.equal(detailAfterEdit.product.name, 'Lifecycle Silk Dress V2');
    assert.equal(detailAfterEdit.product.hardware_uid, '99887766');

    // 4. Identify scan -> +1 session
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });
    const idRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ uid: '99887766', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(idRes.status, 200);
    assert.equal((await idRes.json()).sessionRecorded, true);

    const sessionsBeforeArchive = Number(env.db.prepare('SELECT COUNT(*) AS cnt FROM interaction_sessions WHERE product_id = ?').get(product.id).cnt);
    assert.equal(sessionsBeforeArchive, 1);

    // 5. Unassign RFID -> tag retired, product appears under rfidStatus=retired, logs/sessions preserved
    const unassignRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uids/product/${product.id}`, {
      method: 'DELETE',
      headers: { Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
    });
    assert.equal(unassignRes.status, 200);
    const retiredList = await (await fetch(`${env.baseUrl}/api/catalog/products?rfidStatus=retired&search=SH-LIFE-001`, {
      headers: { Cookie: admin.cookieHeader },
    })).json();
    assert.equal(retiredList.items.length, 1);
    assert.equal(retiredList.items[0].hardware_uid_status, 'Retired');

    // 6. Soft-delete (archive) product -> historical sessions & scan logs preserved
    const delRes = await fetch(`${env.baseUrl}/api/catalog/products/${product.id}`, {
      method: 'DELETE',
      headers: { Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
    });
    assert.equal(delRes.status, 200);
    const sessionsAfterArchive = Number(env.db.prepare('SELECT COUNT(*) AS cnt FROM interaction_sessions WHERE product_id = ?').get(product.id).cnt);
    assert.equal(sessionsAfterArchive, 1);

    // 7. Cancel intent stops scanning and subsequent uid-scan returns 409 NO_ACTIVE_SCAN_INTENT
    const cancelIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });
    const { intent: cancelIntent } = await cancelIntentRes.json();
    const delIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent/${cancelIntent.intentId}`, {
      method: 'DELETE',
      headers: { Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
    });
    assert.equal(delIntentRes.status, 200);

    const postCancelCmd = await (await fetch(`${env.baseUrl}/api/rfid/hardware/device-command`, {
      headers: { 'X-RFID-API-Key': env.config.rfidApiKey },
    })).json();
    assert.equal(postCancelCmd.active, false);

    const postCancelScan = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ uid: '99887766', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(postCancelScan.status, 409);

    // 8. Expired intent stops scanning and returns 409 NO_ACTIVE_SCAN_INTENT
    const expIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'identify', ttlSec: 1 }),
    });
    assert.equal(expIntentRes.status, 201);
    await new Promise((r) => setTimeout(r, 1300));
    const postExpScan = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ uid: '99887766', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(postExpScan.status, 409);
  } finally {
    env.close();
  }
});

test('Heartbeat activeIntent reflects SCANNING, CONFIRMATION_PENDING, CANCELLED, EXPIRED and assign-confirm enforces 403/404', async () => {
  const env = createMemoryEnv();
  try {
    const admin = await loginAs(env.baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const otherUser = await loginAs(env.baseUrl, 'staff@stylehub.in', 'Staff@1234');
    const prodRes = await fetch(`${env.baseUrl}/api/catalog/products?limit=1`, {
      headers: { Cookie: admin.cookieHeader },
    });
    const { items } = await prodRes.json();
    const product = items[0];
    assert.ok(product?.id);

    const postHeartbeat = async () => {
      const r = await fetch(`${env.baseUrl}/api/rfid/hardware/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
        body: JSON.stringify({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -50 }),
      });
      assert.equal(r.status, 200);
      return r.json();
    };

    // 1. SCANNING -> heartbeat returns active=true
    const regIntentRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'register', productId: product.id, ttlSec: 60 }),
    });
    assert.equal(regIntentRes.status, 201);
    const { intent: regIntent } = await regIntentRes.json();

    const hbScanning = await postHeartbeat();
    assert.equal(hbScanning.activeIntent.active, true);
    assert.equal(hbScanning.activeIntent.state, 'SCANNING');
    assert.equal(hbScanning.activeIntent.intentId, regIntent.intentId);

    // 2. CONFIRMATION_PENDING -> heartbeat returns active=false
    const detRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': env.config.rfidApiKey },
      body: JSON.stringify({ uid: '1234ABCD', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: regIntent.intentId }),
    });
    assert.equal(detRes.status, 200);
    assert.equal((await detRes.json()).state, 'CONFIRMATION_PENDING');

    const hbPending = await postHeartbeat();
    assert.equal(hbPending.activeIntent.active, false);

    // 3. Unauthorized session attempting assign-confirm -> 403
    const unauthConfirm = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: otherUser.cookieHeader, 'x-csrf-token': otherUser.csrfToken },
      body: JSON.stringify({ intentId: regIntent.intentId, productId: product.id, uid: '1234ABCD' }),
    });
    assert.equal(unauthConfirm.status, 403);

    // 4. Invalid productId on assign-confirm -> 404
    const badProdConfirm = await fetch(`${env.baseUrl}/api/rfid/hardware/assign-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ intentId: regIntent.intentId, productId: 9999999, uid: '1234ABCD' }),
    });
    assert.equal(badProdConfirm.status, 404);

    // 5. After cancellation -> heartbeat returns active=false
    const cancelRes = await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'identify', ttlSec: 60 }),
    });
    const { intent: cancelIntent } = await cancelRes.json();
    assert.equal((await postHeartbeat()).activeIntent.active, true);

    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent/${cancelIntent.intentId}`, {
      method: 'DELETE',
      headers: { Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
    });
    assert.equal((await postHeartbeat()).activeIntent.active, false);

    // 6. After expiry -> heartbeat returns active=false
    await fetch(`${env.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'identify', ttlSec: 1 }),
    });
    assert.equal((await postHeartbeat()).activeIntent.active, true);
    await new Promise((r) => setTimeout(r, 1250));
    assert.equal((await postHeartbeat()).activeIntent.active, false);
  } finally {
    env.close();
  }
});

test('RfidScanModal heartbeat watchdog marks Online, times out to Offline, recovers Online, and cleans up', async () => {
  const listeners = new Set();
  let unsubscribed = false;
  const statuses = [];

  const subscribe = (eventType, handler) => {
    assert.equal(eventType, 'hardware_uid_heartbeat');
    listeners.add(handler);
    return () => {
      unsubscribed = true;
      listeners.delete(handler);
    };
  };

  const watchdog = createHeartbeatWatchdog({
    subscribe,
    timeoutMs: 80,
    checkIntervalMs: 25,
    onStatusChange: (isOnline) => statuses.push(isOnline),
  });

  // 1. Recent heartbeat -> Online
  for (const fn of listeners) fn({ rc522Connected: true, rssi: -55 });
  assert.equal(statuses[statuses.length - 1], true);

  // 2. Missing heartbeat beyond timeout -> Offline
  await new Promise((r) => setTimeout(r, 140));
  assert.equal(statuses[statuses.length - 1], false);

  // 3. New heartbeat restores Online
  for (const fn of listeners) fn({ payload: { rc522Connected: true, rssi: -52 } });
  assert.equal(statuses[statuses.length - 1], true);

  // 4. Cleanup clears timers & subscriptions
  watchdog.destroy();
  assert.equal(unsubscribed, true);
  assert.equal(listeners.size, 0);
  const countAtDestroy = statuses.length;
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(statuses.length, countAtDestroy);
});
