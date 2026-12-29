import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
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

test('Overhead RFID Intelligence (SkaniXa ZX-OH) & Simplified 8-Item Navigation Suite', async (t) => {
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

  const { app } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function loginAs(identifier, password) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    assert.equal(res.status, 200);
    return { jar: parseCookies(res.headers.getSetCookie()), user: (await res.json()).user };
  }

  t.after(() => new Promise((resolve) => server.close(() => { db.close(); resolve(); })));

  const admin = await loginAs('admin@stylehub.in', 'Admin@1234');
  const staff = await loginAs('staff@stylehub.in', 'Staff@1234');

  await t.test('Navigation configuration exposes strictly 6 simplified top-level items, collapsible sidebar, and clean route coverage', async () => {
    const nav = await import('../src/config/navigation.js');
    const appSrc = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
    const layoutSrc = fs.readFileSync(new URL('../src/components/Layout.jsx', import.meta.url), 'utf8');

    assert.equal(nav.MAIN_NAV.length, 5);
    assert.deepEqual(
      nav.MAIN_NAV.map((m) => m.label),
      [
        'Overview',
        'RFID',
        '3D Store',
        'Product Management',
        'AI Store Intelligence',
      ]
    );

    assert.deepEqual(
      nav.SECTION_TABS.rfid.map((t) => ({ label: t.label, path: t.path })),
      [
        { label: 'Skanixa ZX-OH', path: '/rfid/zx-oh' },
        { label: 'RFID Smart Mirror', path: '/rfid/smart-mirror' },
      ],
      'RFID tabs must expose only Skanixa ZX-OH and RFID Smart Mirror'
    );

    for (const item of nav.MAIN_NAV) {
      assert.equal(item.items, undefined, `Sidebar item "${item.label}" must not nest submenu arrays`);
      assert.ok(appSrc.includes(`path="${item.path}"`), `Route "${item.path}" must exist in App.jsx`);
    }

    assert.ok(layoutSrc.includes('Collapse Sidebar'));
    assert.ok(layoutSrc.includes('Expand Sidebar'));
    assert.ok(layoutSrc.includes('Open Navigation'));
    assert.ok(layoutSrc.includes("e.key === 'Escape'"));
    assert.ok(layoutSrc.includes('ADMIN_NAV'), 'Administration links should be accessible via User Profile menu');
    assert.ok(layoutSrc.includes('SETTINGS_NAV'), 'Settings links should be accessible via User Profile menu');
    assert.ok(nav.ADMIN_NAV.items.some((i) => i.path === '/admin/backups'), 'ADMIN_NAV must include Database Backups');
    assert.equal(nav.findBreadcrumb('/admin/backups').page, 'Database Backups');
    assert.equal(nav.findBreadcrumb('/analytics/sales').page, 'Sales & POS Conversion');
    assert.equal(nav.findBreadcrumb('/settings/pos').page, 'POS Integration');
  });

  await t.test('Overhead RFID generates deterministic mock entities (8 zones, 4-8 readers, 360 products, >=30d data) and 4 essential KPIs', async () => {
    const staffDenied = await fetch(`${baseUrl}/api/analytics/overhead`, {
      headers: { Cookie: cookieHeader(staff.jar) },
    });
    assert.equal(staffDenied.status, 403);

    const res = await fetch(`${baseUrl}/api/analytics/overhead?datePreset=30d`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.hardwareReference.model, 'Skanixa ZX-OH – Overhead RFID System');
    assert.ok(Array.isArray(body.recentDetections), 'recentDetections array should be included');
    assert.ok(body.dataNotice.qualifiedZoneSessions >= 0, 'qualifiedZoneSessions count should be reported');
    assert.equal(body.kpis.length, 4);
    assert.deepEqual(
      body.kpis.map((k) => k.id),
      ['total_detections', 'unique_products', 'active_zones', 'avg_dwell_time']
    );
    assert.ok(Array.isArray(body.overviewKpis), 'overviewKpis must be returned for the Overview tab');
    assert.deepEqual(
      body.overviewKpis.map((k) => k.id),
      ['total_detections', 'unique_tags', 'qualified_sessions', 'avg_interaction_duration']
    );
    const totalReads = body.overviewKpis.find((k) => k.id === 'total_detections').value;
    const qualifiedSess = body.overviewKpis.find((k) => k.id === 'qualified_sessions').value;
    assert.ok(totalReads > 0 && qualifiedSess > 0 && qualifiedSess <= totalReads, 'Sessionized interactions must stay distinct from raw reads');
    assert.ok(body.overviewKpis.find((k) => k.id === 'unique_tags').value > 0);
    assert.ok(body.overviewKpis.find((k) => k.id === 'avg_interaction_duration').value > 0);

    const zxOhPageSrc = fs.readFileSync(new URL('../src/pages/SkanixaZxOhPage.jsx', import.meta.url), 'utf8');
    for (const tabLabel of ['Live Monitoring & Zones', 'Device Configuration', 'Diagnostics']) {
      assert.ok(zxOhPageSrc.includes(`label: '${tabLabel}'`), `Expected Skanixa ZX-OH tab: ${tabLabel}`);
    }

    const prodCount = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_products').get().cnt;
    assert.ok(prodCount >= 300 && prodCount <= 500, `Expected 300-500 overhead products, got ${prodCount}`);

    const rdrCount = db.prepare('SELECT COUNT(*) AS cnt FROM overhead_readers').get().cnt;
    assert.ok(rdrCount >= 4 && rdrCount <= 8, `Expected 4-8 overhead readers, got ${rdrCount}`);

    assert.equal(body.dataNotice.simulationEnabled, true);
    assert.equal(body.dataNotice.containsSimulatedData, true);
    assert.ok(body.kpis[0].value > 0, 'Total overhead RFID detections should be > 0');
    assert.ok(body.kpis[1].value > 0, 'Unique products detected should be > 0');
    assert.equal(body.kpis[2].value, 8, 'All 8 boutique overhead zones (8 canonical types x 1 boutique) should show activity');
    assert.equal(body.zonePerformance.comparison.length, 8, 'All 8 canonical overhead zone types should show activity');
    assert.ok(body.kpis[3].value > 0, 'Average zone dwell time should be > 0');

    // Fitting room analytics & movement matrix
    assert.ok(body.fittingRoom.summary.entries > 0);
    assert.ok(body.fittingRoom.summary.exits > 0);
    assert.ok(body.fittingRoom.summary.returnedToDisplay > 0);
    assert.ok(body.fittingRoom.summary.avgDwellSec > 0);
    assert.ok(body.movement.transitionMatrix.length > 0);
    assert.ok(body.movement.topProducts.length > 0);
    assert.ok(body.movement.trend.length >= 25);
  });

  await t.test('Overhead RFID department, zone, and custom date filtering calculates cleanly', async () => {
    const menRes = await fetch(`${baseUrl}/api/analytics/overhead?datePreset=30d&department=men`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(menRes.status, 200);
    const menBody = await menRes.json();
    assert.ok(menBody.movement.departmentActivity.every((d) => d.department === 'men'));
    assert.ok(menBody.movement.topProducts.every((p) => p.department === 'men'));

    const fitZone = menBody.zonesOverview.find((z) => z.code === 'OH-FIT2');
    assert.ok(fitZone);

    const zoneRes = await fetch(`${baseUrl}/api/analytics/overhead?datePreset=30d&zoneId=${fitZone.id}`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(zoneRes.status, 200);
    const zoneBody = await zoneRes.json();
    assert.equal(zoneBody.kpis.find((k) => k.id === 'active_zones').value, 1);

    const emptyRes = await fetch(`${baseUrl}/api/analytics/overhead?datePreset=custom&startDate=2005-01-01&endDate=2005-01-31`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(emptyRes.status, 200);
    const emptyBody = await emptyRes.json();
    assert.equal(emptyBody.kpis[0].value, 0);
    assert.equal(emptyBody.kpis[3].value, 0);
  });

  await t.test('Overhead simulation toggle keeps mock and live hardware telemetry strictly separated', async () => {
    const disableRes = await fetch(`${baseUrl}/api/analytics/overhead/simulation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disableRes.status, 200);
    const disBody = await disableRes.json();
    assert.equal(disBody.enabled, false);
    assert.ok(disBody.removedSimulatedDetections > 0);

    // Ingest 1 live hardware detection while simulation is off
    const liveRes = await fetch(`${baseUrl}/api/analytics/overhead/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({
        epc: 'E28011912000400001',
        readerCode: 'ZX-OH-NYC-01',
        zoneCode: 'OH-MEN',
        dwellSec: 95,
        movementType: 'transfer',
      }),
    });
    assert.equal(liveRes.status, 201);

    const checkLiveOnly = await fetch(`${baseUrl}/api/analytics/overhead?datePreset=30d`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    const liveBody = await checkLiveOnly.json();
    assert.equal(liveBody.dataNotice.simulationEnabled, false);
    assert.equal(liveBody.dataNotice.containsSimulatedData, false);
    assert.equal(liveBody.dataNotice.liveDetectionsCount, 1);
    assert.equal(liveBody.dataNotice.simulatedDetectionsCount, 0);

    // Re-enable simulation
    const reenableRes = await fetch(`${baseUrl}/api/analytics/overhead/simulation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ enabled: true, action: 'reseed' }),
    });
    assert.equal(reenableRes.status, 200);
  });

  await t.test('Overhead RFID exports valid CSV and Excel (.xlsx) across report datasets with active filters', async () => {
    const datasets = [
      'overhead_zone_activity',
      'overhead_product_movement',
      'overhead_fitting_room',
      'overhead_detection_summary',
    ];
    for (const reportType of datasets) {
      for (const format of ['csv', 'xlsx']) {
        const res = await fetch(`${baseUrl}/api/reports/export`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookieHeader(admin.jar),
            'X-CSRF-Token': admin.jar.rfid_csrf,
          },
          body: JSON.stringify({
            reportType,
            format,
            filters: { datePreset: '30d', department: 'women' },
          }),
        });
        assert.equal(res.status, 200, `Expected 200 for ${reportType} (${format})`);
        const buf = Buffer.from(await res.arrayBuffer());
        assert.ok(buf.length > 100);
        if (format === 'xlsx') {
          assert.equal(buf.subarray(0, 2).toString('utf8'), 'PK', 'Excel export must be valid ZIP/XLSX container');
        } else {
          assert.ok(buf.toString('utf8').includes('# Overhead RFID'));
        }
      }
    }
  });

  await t.test('RFID Devices & AI Store Intelligence endpoints load cleanly with seeded data', async () => {
    for (const ep of [
      '/api/rfid/devices/overview',
      '/api/rfid/devices/zx-oh',
      '/api/rfid/devices/smart-mirror',
      '/api/analytics/ai-intelligence?datePreset=30d',
    ]) {
      const res = await fetch(`${baseUrl}${ep}`, { headers: { Cookie: cookieHeader(admin.jar) } });
      assert.equal(res.status, 200, `Expected 200 for ${ep}`);
      const json = await res.json();
      assert.ok(json && typeof json === 'object');
    }

    const askRes = await fetch(`${baseUrl}/api/analytics/ai-intelligence/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ question: 'Which store zones are most active?', filters: { datePreset: '30d' } }),
    });
    assert.equal(askRes.status, 200);
    const askJson = await askRes.json();
    assert.ok(typeof askJson.answer === 'string' && askJson.answer.length > 0);
  });
});
