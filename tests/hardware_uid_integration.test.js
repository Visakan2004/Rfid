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

    // 3. Simulate ESP32 posting UID with X-RFID-API-Key
    const scanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '04:A1:B2:C3', deviceId: 'ESP32-RC522-01', trigger: 'button' }),
    });
    assert.equal(scanRes.status, 200);
    const scanBody = await scanRes.json();
    assert.equal(scanBody.ok, true);
    assert.equal(scanBody.uid, '04A1B2C3');
    assert.equal(scanBody.product.id, product.id);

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

    // 7. Unknown UID returns 404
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

    const menScanRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: '135A6BC9', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(menScanRes.status, 200);
    const menScanBody = await menScanRes.json();
    assert.equal(menScanBody.product.sku, 'MEN-SHT-315');
    assert.equal(menScanBody.uid, '135A6BC9');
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

    const regD3Scan = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'D37F11C8', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(regD3Scan.status, 200);
    const regD3Body = await regD3Scan.json();
    assert.equal(regD3Body.mode, 'register');
    assert.equal(regD3Body.uid, 'D37F11C8');
    assert.equal(regD3Body.product.id, menProduct.id);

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

    // 3. Register UID with valid API key -> 200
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

    const regRes = await fetch(`${env.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RFID-API-Key': env.config.rfidApiKey,
      },
      body: JSON.stringify({ uid: 'AABBCCDD', deviceId: 'ESP32-RC522-01', trigger: 'auto' }),
    });
    assert.equal(regRes.status, 200);
    const regBody = await regRes.json();
    assert.equal(regBody.ok, true);
    assert.equal(regBody.mode, 'register');

    const beforeEventsCount = Number(env.db.prepare('SELECT COUNT(*) AS cnt FROM rfid_events').get().cnt);

    // 4. Valid registered UID with valid API key -> 200 identified, without polluting rfid_events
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
    assert.equal(logCount, 2);

    // 5. Unregistered UID scan -> 404 + broadcast hardware_uid_scan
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
    assert.equal(feed.summary.totalScans, 3);
    assert.equal(feed.summary.registeredScans, 2);
    assert.equal(feed.summary.unregisteredScans, 1);
    assert.equal(feed.recentScans.length, 3);

    const broadcasts = env.sentEvents.filter((e) => e.target === 'broadcast' && e.type === 'hardware_uid_scan');
    assert.equal(broadcasts.length, 3);

    // 7. Duplicate prevention via requestId idempotency (retry returns cached response without duplicate log/broadcast)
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
    assert.equal(logCountAfterRetry, 3); // 2 earlier + 1 new (retry did not duplicate)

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

    // Register UID to targetProduct
    const intentRes = await fetch(`${srv.baseUrl}/api/rfid/hardware/scan-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookieHeader, 'x-csrf-token': admin.csrfToken },
      body: JSON.stringify({ mode: 'register', productId: targetProduct.id, ttlSec: 60 }),
    });
    assert.equal(intentRes.status, 201);
    const regRes = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'CAFEBABE', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'reg-1' }),
    });
    assert.equal(regRes.status, 200);

    // Test 1: Scan registered tag once -> +1 session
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
    const unreg = await fetch(`${srv.baseUrl}/api/rfid/hardware/uid-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': rfidApiKey },
      body: JSON.stringify({ uid: 'DEAD9999', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'unreg-1' }),
    });
    assert.equal(unreg.status, 404);

    // Test 4: Simulate HTTP retry with same requestId -> only 1 session recorded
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
