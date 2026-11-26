import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';

function parseCookies(setCookieHeaders = []) {
  const jar = {};
  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(';');
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) jar[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

test('End-to-End Administration, Reader Health, CSV Import & Recalculation Suite', async (t) => {
  const config = loadConfig({ nodeEnv: 'test', dbPath: ':memory:', loginRateLimitMax: 100 });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: true });

  const { app, rfidService } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(() => { db.close(); resolve(); })));

  // Login as Super Admin
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'Admin@1234' }),
  });
  const jar = parseCookies(loginRes.headers.getSetCookie());
  const headers = {
    'Content-Type': 'application/json',
    Cookie: cookieHeader(jar),
    'X-CSRF-Token': jar.rfid_csrf,
  };

  await t.test('creates store, zone, product, reader, tag, and ingests CSV batch', async () => {
    const storeRes = await fetch(`${baseUrl}/api/catalog/stores`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: 'STR-CHI-03', name: 'Chicago Flagship', city: 'Chicago', country: 'USA' }),
    });
    assert.equal(storeRes.status, 201);
    const { store } = await storeRes.json();

    const zoneRes = await fetch(`${baseUrl}/api/catalog/zones`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ store_id: store.id, code: 'Z-CHI-MAIN', name: 'Chicago Main Gallery', zone_type: 'display' }),
    });
    assert.equal(zoneRes.status, 201);
    const { zone } = await zoneRes.json();

    const prodRes = await fetch(`${baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sku: 'DRS-CHI-900',
        name: 'Chicago Silk Evening Gown',
        dress_type: 'Evening Gown',
        dress_size: 'S',
        dress_color: 'Aubergine',
        store_id: store.id,
        default_zone_id: zone.id,
        unit_price: 499,
      }),
    });
    assert.equal(prodRes.status, 201);
    const { product } = await prodRes.json();
    assert.equal(product.dress_type, 'Evening Gown');
    assert.equal(product.dress_size, 'S');
    assert.equal(product.dress_color, 'Aubergine');

    const rdrRes = await fetch(`${baseUrl}/api/rfid/readers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        reader_code: 'RDR-CHI-01',
        name: 'Chicago Live Gate',
        store_id: store.id,
        store_zone_id: zone.id,
        is_live_hardware: true,
      }),
    });
    assert.equal(rdrRes.status, 201);

    const tagRes = await fetch(`${baseUrl}/api/rfid/tags`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ epc: 'E280CHI000000001', product_id: product.id, store_id: store.id }),
    });
    assert.equal(tagRes.status, 201);

    const csvRes = await fetch(`${baseUrl}/api/rfid/import-csv`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        csvText: [
          'tag_epc,reader_code,timestamp,rssi',
          'E280CHI000000001,RDR-CHI-01,2026-11-25T09:00:00.000Z,-52',
          'E280CHI000000001,RDR-CHI-01,2026-11-25T09:00:25.000Z,-50',
        ].join('\n'),
      }),
    });
    assert.equal(csvRes.status, 200);
    const csvBody = await csvRes.json();
    assert.equal(csvBody.processed, 2);

    // Live hardware reader offline alert triggers when heartbeat is stale
    db.prepare(`UPDATE rfid_readers SET status = 'online', last_heartbeat_at = '2020-01-01T00:00:00.000Z' WHERE reader_code = 'RDR-CHI-01'`).run();
    const health = rfidService.evaluateReaderHealth();
    assert.ok(health.transitions.some((tr) => tr.readerCode === 'RDR-CHI-01' && tr.to === 'offline'));

    const notifRes = await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: cookieHeader(jar) } });
    const notifs = await notifRes.json();
    assert.ok(notifs.items.some((n) => n.alert_type === 'reader_offline' && n.title.includes('RDR-CHI-01')));
  });

  await t.test('creates user, updates settings, and recalculates interaction sessions', async () => {
    const rolesRes = await fetch(`${baseUrl}/api/admin/roles`, { headers: { Cookie: cookieHeader(jar) } });
    const { roles } = await rolesRes.json();
    const analystRole = roles.find((r) => r.slug === 'analyst');

    const userRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        username: 'qa_analyst',
        email: 'qa@retailpulse.io',
        full_name: 'QA Analyst',
        password: 'QaPassword@123',
        role_id: analystRole.id,
      }),
    });
    assert.equal(userRes.status, 201);

    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ settings: { short_session_max_sec: '20', session_inactivity_timeout_sec: '240' } }),
    });
    assert.equal(settingsRes.status, 200);

    const recalcRes = await fetch(`${baseUrl}/api/analytics/recalculate-sessions`, {
      method: 'POST',
      headers,
    });
    assert.equal(recalcRes.status, 200);
    const recalcBody = await recalcRes.json();
    assert.ok(recalcBody.summary.sessionsCreated > 0);
    assert.equal(recalcBody.summary.rules.inactivityTimeoutSec, 240);

    const dqRes = await fetch(`${baseUrl}/api/rfid/data-quality`, { headers: { Cookie: cookieHeader(jar) } });
    assert.equal(dqRes.status, 200);
    const dqBody = await dqRes.json();
    assert.ok(dqBody.eventStats.processed_events > 0);
  });
});
