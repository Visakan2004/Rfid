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

test('Simplified 5-Area 3D Store, Trial Rooms, Embedded Smart Mirrors & POS Billing Suite', async (t) => {
  const config = loadConfig({
    nodeEnv: 'test',
    dbPath: ':memory:',
    loginRateLimitMax: 100,
    rfidApiKey: 'test-rfid-secret-key',
  });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: true });

  const { app, simulationService } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@stylehub.in', password: 'Admin@1234' }),
  });
  assert.equal(loginRes.status, 200);
  const jar = parseCookies(loginRes.headers.getSetCookie());
  const headers = { Cookie: cookieHeader(jar), 'X-CSRF-Token': jar.rfid_csrf };

  t.after(() => {
    try { simulationService.stopSimulation(); } catch {}
    return new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
  });

  await t.test('exposes strictly 5 functional store areas and 3 department sessions (Kids aggregates Boys/Girls/Baby)', async () => {
    const res = await fetch(`${baseUrl}/api/analytics/digital-twin?datePreset=30d`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.areas.length, 5);
    assert.deepEqual(
      body.areas.map((a) => a.code).sort(),
      ['BILLING', 'KIDS', 'MEN', 'TRIAL', 'WOMEN']
    );
    assert.ok(!body.areas.some((a) => a.code === 'Z11' || /stockroom/i.test(a.name)), 'Stockroom must not appear in simplified areas');
    assert.ok(!body.areas.some((a) => a.code === 'Z10' || /smart mirror zone/i.test(a.name)), 'Separate Smart Mirror zone must not appear');

    assert.equal(body.departmentSessions.length, 3);
    assert.deepEqual(
      body.departmentSessions.map((d) => d.department).sort(),
      ['kids', 'men', 'women']
    );
    const kidsSess = body.departmentSessions.find((d) => d.department === 'kids');
    assert.ok(kidsSess.demographicBreakdowns);
    assert.ok('boys' in kidsSess.demographicBreakdowns && 'girls' in kidsSess.demographicBreakdowns && 'baby' in kidsSess.demographicBreakdowns);
  });

  await t.test('maps Smart Mirrors inside Trial Rooms TR-01..TR-03 and preserves POS-only billing metrics', async () => {
    const res = await fetch(`${baseUrl}/api/analytics/digital-twin?datePreset=30d`, { headers });
    const body = await res.json();

    assert.equal(body.trialRooms.length, 3);
    assert.deepEqual(body.trialRooms.map((r) => r.room_code), ['TR-01', 'TR-02', 'TR-03']);
    assert.deepEqual(body.trialRooms.map((r) => r.mirror_code), ['Mirror-01', 'Mirror-02', 'Mirror-03']);
    assert.equal(body.smartMirrors.length, 3);
    for (const m of body.smartMirrors) {
      assert.match(m.parentTrialRoomCode, /^TR-0[1-3]$/);
    }

    assert.ok(body.billing);
    assert.equal(typeof body.billing.posTransactions, 'number');
    assert.equal(typeof body.billing.salesValueInr, 'number');
    assert.equal(typeof body.billing.returnsCount, 'number');

    // Interactive room status update
    const updRes = await fetch(`${baseUrl}/api/analytics/digital-twin/trial-rooms/TR-01`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Occupied' }),
    });
    assert.equal(updRes.status, 200);
    const updatedRoom = await updRes.json();
    assert.equal(updatedRoom.status, 'Occupied');
  });

  await t.test('live fitting_room simulation links trial room + mirror session without overwriting history or creating duplicates', async () => {
    const beforeBaseline = db.prepare(`SELECT COUNT(*) AS c FROM interaction_sessions WHERE is_baseline = 1`).get().c;
    const simState = await simulationService.startSimulation({
      scenario: 'fitting_room_interaction',
      speed: 2,
      totalSteps: 2,
      immediateSteps: 1,
    });
    assert.ok(simState.isRunning || ['running', 'completed'].includes(simState.activeRun?.status));
    simulationService.stopSimulation();

    const trSessCnt = db.prepare(`SELECT COUNT(*) AS c FROM trial_room_sessions WHERE data_source = 'simulated'`).get().c;
    assert.ok(trSessCnt >= 1, 'Expected live simulated trial_room_sessions record');

    // Trigger Smart Mirror interaction inside TR-01: should append event without duplicating session row
    const sessCountBefore = db.prepare(`SELECT COUNT(*) AS c FROM mirror_sessions WHERE mirror_code = 'Mirror-01'`).get().c;
    const miRes = await fetch(`${baseUrl}/api/analytics/digital-twin/mirror-interact`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mirrorCode: 'Mirror-01', action: 'SIZE_SELECTED', value: 'Size M' }),
    });
    assert.equal(miRes.status, 200);
    const sessCountAfter = db.prepare(`SELECT COUNT(*) AS c FROM mirror_sessions WHERE mirror_code = 'Mirror-01'`).get().c;
    assert.equal(sessCountAfter, sessCountBefore);

    // Reset clears live simulation only while preserving baseline
    simulationService.resetSimulationActivity();
    const afterBaseline = db.prepare(`SELECT COUNT(*) AS c FROM interaction_sessions WHERE is_baseline = 1`).get().c;
    assert.equal(afterBaseline, beforeBaseline);

    // Historical journeys still accessible and map into simplified 5 areas
    const jRes = await fetch(`${baseUrl}/api/analytics/digital-twin/journeys`, { headers });
    assert.equal(jRes.status, 200);
    const jBody = await jRes.json();
    assert.ok(Array.isArray(jBody.journeys));
  });

  await t.test('Skanixa ZX-O device detail exposes strictly the 5 simplified store zones and filters cleanly', async () => {
    const res = await fetch(`${baseUrl}/api/rfid/devices/zx-oh`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.zoneMonitoring.zones.length, 5);
    assert.deepEqual(
      body.zoneMonitoring.zones.map((z) => z.name),
      ["Men's Wear", "Women's Wear", "Kids' Wear", 'Trial Room', 'Billing / Checkout']
    );
    assert.equal(body.allZones.length, 5);

    const kidsRes = await fetch(`${baseUrl}/api/rfid/devices/zx-oh?zoneId=KIDS`, { headers });
    assert.equal(kidsRes.status, 200);
    const kidsBody = await kidsRes.json();
    assert.ok(Array.isArray(kidsBody.liveMonitoring.events));
  });
});
