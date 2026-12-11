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

test('Phase 4 Simulation Studio, 500-Garment Baseline, 6 Zones, 4 Virtual Readers & Two-Pipeline Separation Suite', async (t) => {
  const config = loadConfig({
    nodeEnv: 'test',
    dbPath: ':memory:',
    loginRateLimitMax: 100,
    rfidApiKey: 'test-rfid-secret-key',
  });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: true, seed: 20261127 });

  const { app, simulationService } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    simulationService.shutdown();
    return new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
  });

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'Admin@1234' }),
  });
  assert.equal(loginRes.status, 200);
  const jar = parseCookies(loginRes.headers.getSetCookie());
  const headers = {
    'Content-Type': 'application/json',
    Cookie: cookieHeader(jar),
    'X-CSRF-Token': jar.rfid_csrf,
  };

  await t.test('verifies 500 garments (300 women / 200 men), 6 logical zones, and 4 virtual readers', async () => {
    const prodCounts = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN department = 'women' THEN 1 ELSE 0 END) AS women,
        SUM(CASE WHEN department = 'men' THEN 1 ELSE 0 END) AS men,
        SUM(CASE WHEN barcode IS NOT NULL AND style != '' AND garment_type != '' THEN 1 ELSE 0 END) AS with_attrs
      FROM products
      WHERE deleted_at IS NULL AND is_active = 1
    `).get();
    assert.equal(prodCounts.total, 500);
    assert.equal(prodCounts.women, 300);
    assert.equal(prodCounts.men, 200);
    assert.equal(prodCounts.with_attrs, 500);

    const activeStores = db.prepare(`SELECT id, name FROM stores WHERE deleted_at IS NULL`).all();
    assert.equal(activeStores.length, 1);
    assert.equal(activeStores[0].name, 'StyleHub Fashion Store');

    const otherStoreProducts = db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE store_id != ? AND deleted_at IS NULL`).get(activeStores[0].id).cnt;
    assert.equal(otherStoreProducts, 0);

    const store1Zones = db.prepare(`
      SELECT code, name FROM store_zones WHERE store_id = ? AND deleted_at IS NULL ORDER BY code ASC
    `).all(activeStores[0].id);
    assert.deepEqual(
      store1Zones.map((z) => z.code),
      ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09', 'Z10', 'Z11']
    );
    for (const expectedName of ["Men's Section", "Women's Section", "Boys' Section", "Girls' Section", 'Baby Section', 'Fitting Room', 'Smart Mirror Zone', 'Stockroom']) {
      assert.ok(store1Zones.some((z) => z.name === expectedName), `Expected zone "${expectedName}" on StyleHub Fashion Store`);
    }

    const stateRes = await fetch(`${baseUrl}/api/rfid/simulation/state`, { headers });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.virtualReaders.length, 4);
    assert.deepEqual(
      state.virtualReaders.map((r) => r.reader_code),
      ['VR-01', 'VR-02', 'VR-03', 'VR-04']
    );
    // Many-to-many mapping (4 readers cover >4 zone assignments)
    assert.ok(state.readerZoneAssignments.length > 4);
    assert.ok(state.stats.baselineEvents > 1000);
  });

  await t.test('keeps Pipeline B (Physical Skanixa) pending and strictly isolated from synthetic readers', async () => {
    const statusRes = await fetch(`${baseUrl}/api/rfid/physical/status`, { headers });
    assert.equal(statusRes.status, 200);
    const phys = await statusRes.json();
    assert.equal(phys.status, 'pending');
    assert.equal(phys.stats.totalEvents, 0);

    // Reject virtual reader on physical endpoint
    const badVirt = await fetch(`${baseUrl}/api/rfid/physical/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': config.rfidApiKey },
      body: JSON.stringify({ tagEpc: 'E2801170202600000001', readerCode: 'VR-01' }),
    });
    assert.equal(badVirt.status, 400);

    // Register a physical reader and ingest a physical event
    const rdrRes = await fetch(`${baseUrl}/api/rfid/readers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        reader_code: 'PHYS-ZXOH-01',
        name: 'Physical Skanixa Test Gate',
        model: 'Skanixa ZX-OH',
        store_id: 1,
        store_zone_id: 1,
        integration_mode: 'http',
        is_live_hardware: true,
      }),
    });
    assert.equal(rdrRes.status, 201);

    const okPhys = await fetch(`${baseUrl}/api/rfid/physical/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'PHYS-EVT-001',
        tagEpc: 'E2801170202600000001',
        readerCode: 'PHYS-ZXOH-01',
        rssi: -51.5,
        phaseDeg: 142.3,
      }),
    });
    assert.equal(okPhys.status, 201);
    const physEv = await okPhys.json();
    assert.equal(physEv.event.pipeline, 'physical');
    assert.equal(physEv.event.data_source_label, 'PHYSICAL_SKANIXA');
  });

  await t.test('Simulation Studio Start/Pause/Resume/Stop and Reset preserves 30-day baseline and physical data', async () => {
    const baselineBefore = db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE is_baseline = 1`).get().cnt;
    const physicalBefore = db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE pipeline = 'physical'`).get().cnt;
    assert.ok(baselineBefore > 1000);
    assert.equal(physicalBefore, 1);

    // Start fitting-room scenario
    const startRes = await fetch(`${baseUrl}/api/rfid/simulation/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        scenario: 'fitting_room_interaction',
        seed: 999111,
        speed: 1,
        totalSteps: 5,
        immediateSteps: 2,
      }),
    });
    assert.equal(startRes.status, 200);
    const startState = await startRes.json();
    assert.equal(startState.activeRun.status, 'running');
    assert.ok(startState.stats.studioEvents > 0);

    const pauseRes = await fetch(`${baseUrl}/api/rfid/simulation/pause`, { method: 'POST', headers, body: '{}' });
    assert.equal((await pauseRes.json()).activeRun.status, 'paused');

    const resumeRes = await fetch(`${baseUrl}/api/rfid/simulation/resume`, { method: 'POST', headers, body: '{}' });
    assert.equal((await resumeRes.json()).activeRun.status, 'running');

    const stopRes = await fetch(`${baseUrl}/api/rfid/simulation/stop`, { method: 'POST', headers, body: '{}' });
    assert.equal((await stopRes.json()).activeRun.status, 'stopped');

    // Run missed_reads scenario to verify signal-loss timestamps
    const lossStart = await fetch(`${baseUrl}/api/rfid/simulation/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ scenario: 'missed_reads', seed: 12345, signalLossThresholdSec: 60, totalSteps: 2, immediateSteps: 2 }),
    });
    assert.equal(lossStart.status, 200);

    const sigRes = await fetch(`${baseUrl}/api/rfid/signal-loss`, { headers });
    assert.equal(sigRes.status, 200);
    const sigBody = await sigRes.json();
    assert.ok(sigBody.items.length > 0);
    assert.ok(sigBody.items[0].last_successful_detection_at);
    assert.ok(sigBody.items[0].inferred_signal_loss_start_at);

    // CRITICAL RESET CHECK: Reset clears studioEvents, keeps baselineBefore AND physicalBefore intact
    const resetRes = await fetch(`${baseUrl}/api/rfid/simulation/reset`, { method: 'POST', headers, body: '{}' });
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.state.stats.studioEvents, 0);

    const baselineAfter = db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE is_baseline = 1`).get().cnt;
    const physicalAfter = db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE pipeline = 'physical'`).get().cnt;
    assert.equal(baselineAfter, baselineBefore, 'Reset MUST NOT delete 30-day historical baseline');
    assert.equal(physicalAfter, physicalBefore, 'Reset MUST NOT delete physical hardware events');
  });

  await t.test('Reconfigures virtual reader zones many-to-many and safely regenerates baseline with confirmation', async () => {
    const state = await (await fetch(`${baseUrl}/api/rfid/simulation/state`, { headers })).json();
    const vr1 = state.virtualReaders.find((r) => r.reader_code === 'VR-01');
    const store1Zones = db.prepare(`SELECT id FROM store_zones WHERE store_id = 1 AND code IN ('Z01','Z03','Z05')`).all().map((z) => z.id);

    const assignRes = await fetch(`${baseUrl}/api/rfid/virtual-readers/${vr1.id}/zones`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ zoneIds: store1Zones }),
    });
    assert.equal(assignRes.status, 200);
    const assignBody = await assignRes.json();
    assert.equal(assignBody.state.readerZoneAssignments.filter((a) => a.reader_id === vr1.id).length, 3);

    // Regenerate baseline requires confirm: true
    const deniedRegen = await fetch(`${baseUrl}/api/rfid/simulation/regenerate-baseline`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ seed: 777 }),
    });
    assert.equal(deniedRegen.status, 400);

    const okRegen = await fetch(`${baseUrl}/api/rfid/simulation/regenerate-baseline`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirm: true, seed: 777 }),
    });
    assert.equal(okRegen.status, 200);
    const regenBody = await okRegen.json();
    assert.equal(regenBody.baseline.seed, 777);
    assert.equal(db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events WHERE pipeline = 'physical'`).get().cnt, 1);
  });
});
