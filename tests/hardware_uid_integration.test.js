import test from 'node:test';
import assert from 'node:assert/strict';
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
