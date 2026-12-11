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

async function setupApiContext() {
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
    const jar = parseCookies(res.headers.getSetCookie());
    const body = await res.json();
    return { jar, user: body.user };
  }

  return {
    db,
    config,
    baseUrl,
    loginAs,
    close: () => new Promise((resolve) => server.close(() => { db.close(); resolve(); })),
  };
}

test('Backend API, RFID Sessionization, Analytics, RBAC & Reports Suite', async (t) => {
  const ctx = await setupApiContext();
  t.after(() => ctx.close());

  const admin = await ctx.loginAs('admin@retailpulse.io', 'Admin@1234');
  const staff = await ctx.loginAs('staff@retailpulse.io', 'Staff@1234');
  const analyst = await ctx.loginAs('analyst@retailpulse.io', 'Analyst@1234');

  await t.test('enforces RBAC permissions on protected routes', async () => {
    const unauth = await fetch(`${ctx.baseUrl}/api/analytics/executive`);
    assert.equal(unauth.status, 401);

    // Staff cannot access user management or audit logs
    const staffAdmin = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      headers: { Cookie: cookieHeader(staff.jar) },
    });
    assert.equal(staffAdmin.status, 403);

    // Analyst cannot create users or modify settings
    const analystSettings = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(analyst.jar),
        'X-CSRF-Token': analyst.jar.rfid_csrf,
      },
      body: JSON.stringify({ settings: { platform_name: 'Hacked' } }),
    });
    assert.equal(analystSettings.status, 403);
  });

  await t.test('RFID ingestion validates, deduplicates, handles unknown tags/readers, and sessionizes correctly', async () => {
    // Reject invalid RSSI
    const badRssi = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({ tagEpc: 'E2801170000002001A1', readerCode: 'RDR-NYC-02', rssi: 15 }),
    });
    assert.equal(badRssi.status, 400);

    // Unknown tag handled gracefully as unmapped_tag
    const unknownTag = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'TEST-UNKNOWN-TAG-1',
        tagEpc: 'E2809999999999999999',
        readerCode: 'VR-02',
        rssi: -52,
        timestamp: '2026-11-25T10:00:00.000Z',
      }),
    });
    assert.equal(unknownTag.status, 201);
    const utBody = await unknownTag.json();
    assert.equal(utBody.status, 'unmapped_tag');

    // Unknown reader handled gracefully as unmapped_reader
    const unknownRdr = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'TEST-UNKNOWN-RDR-1',
        tagEpc: 'E2801170202600000001',
        readerCode: 'RDR-UNKNOWN-99',
        rssi: -55,
        timestamp: '2026-11-25T10:00:00.000Z',
      }),
    });
    assert.equal(unknownRdr.status, 201);
    assert.equal((await unknownRdr.json()).status, 'unmapped_reader');

    // Valid event sessionization + idempotent duplicate detection
    const t0 = new Date(Date.now() - 40000).toISOString();
    const t1 = new Date(Date.now() - 20000).toISOString();
    const ev1 = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'IDEMP-EVT-100',
        tagEpc: 'E2801170202600000001',
        readerCode: 'VR-02',
        rssi: -48,
        timestamp: t0,
      }),
    });
    assert.equal(ev1.status, 201);
    const body1 = await ev1.json();
    assert.equal(body1.status, 'processed');
    assert.equal(body1.sessionResult.action, 'created');

    // Duplicate eventId returns deduplicated
    const dupEv1 = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'IDEMP-EVT-100',
        tagEpc: 'E2801170202600000001',
        readerCode: 'VR-02',
        rssi: -48,
        timestamp: t0,
      }),
    });
    assert.equal(dupEv1.status, 201);
    const dupBody = await dupEv1.json();
    assert.equal(dupBody.status, 'duplicate');

    // Follow-up event 20s later extends the same session
    const ev2 = await fetch(`${ctx.baseUrl}/api/rfid/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RFID-API-Key': ctx.config.rfidApiKey },
      body: JSON.stringify({
        eventId: 'IDEMP-EVT-101',
        tagEpc: 'E2801170202600000001',
        readerCode: 'VR-02',
        rssi: -50,
        timestamp: t1,
      }),
    });
    assert.equal(ev2.status, 201);
    const body2 = await ev2.json();
    assert.equal(body2.sessionResult.action, 'extended');
    assert.equal(body2.sessionResult.sessionId, body1.sessionResult.sessionId);
  });

  await t.test('Executive dashboard, Men & Women fashion categories, department comparison, size/colour breakdowns, and empty filters calculate accurately', async () => {
    const catRes = await fetch(`${ctx.baseUrl}/api/catalog/categories`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(catRes.status, 200);
    const cats = await catRes.json();
    assert.equal(cats.items.length, 27);
    assert.equal(cats.items.filter((c) => c.department === 'men').length, 12);
    assert.equal(cats.items.filter((c) => c.department === 'women').length, 15);
    assert.ok(cats.items.some((c) => c.name === 'Dresses' && c.department === 'women'));
    assert.ok(cats.items.some((c) => c.name === 'Blazers' && c.department === 'men'));

    const execRes = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(execRes.status, 200);
    const exec = await execRes.json();
    assert.equal(exec.kpis.length, 6);
    assert.equal(exec.outcomeKpis.length, 4);
    assert.equal(exec.kpis.find((k) => k.id === 'total_tagged_garments').value, 500);
    assert.ok(exec.outcomeKpis.find((k) => k.outcome === 'SOLD').value > 0);
    assert.ok(exec.outcomeKpis.find((k) => k.outcome === 'TRIED').value > 0);
    assert.ok(exec.outcomeKpis.find((k) => k.outcome === 'RETURNED').value > 0);
    assert.ok(exec.outcomeKpis.find((k) => k.outcome === 'UNCLASSIFIED').value > 0);
    const detectionsKpi = exec.kpis.find((k) => k.id === 'total_detections');
    const sessionsKpi = exec.kpis.find((k) => k.id === 'total_sessions');
    assert.ok(detectionsKpi.value >= sessionsKpi.value, 'Raw detections must be >= qualified sessions');
    assert.ok(exec.charts.productRanking.length > 0);
    assert.ok(exec.charts.dressRanking.length > 0);
    assert.ok(exec.charts.zonePerformance.length > 0);
    assert.ok(exec.insights.length > 0);
    assert.ok(exec.departmentComparison.men.totalSessions > 0, 'Men department sessions should be populated');
    assert.ok(exec.departmentComparison.women.totalSessions > 0, 'Women department sessions should be populated');

    // Department filter scoping works accurately
    const menOnlyRes = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d&department=men`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(menOnlyRes.status, 200);
    const menOnly = await menOnlyRes.json();
    assert.ok(menOnly.charts.productRanking.every((p) => p.department === 'men'));

    // Empty dataset window (year 2005) handles zero denominators cleanly with null (N/A) and diagnostics
    const emptyRes = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=custom&startDate=2005-01-01&endDate=2005-01-31`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(emptyRes.status, 200);
    const emptyBody = await emptyRes.json();
    assert.equal(emptyBody.kpis.find((k) => k.id === 'total_sessions').value, 0);
    assert.equal(emptyBody.kpis.find((k) => k.id === 'avg_duration').value, null);
    assert.equal(emptyBody.kpis.find((k) => k.id === 'repeat_rate').value, null);
    assert.equal(emptyBody.dataNotice.dataAvailability.reasonCode, 'no_activity_in_window');

    // Invalid date range & live-only diagnostics
    const invalidRes = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=custom&startDate=2026-11-30&endDate=2026-11-01`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(invalidRes.status, 200);
    assert.equal((await invalidRes.json()).dataNotice.dataAvailability.reasonCode, 'invalid_date_range');

    const liveOnlyRes = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d&storeId=1&dataSource=live`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(liveOnlyRes.status, 200);
    assert.equal((await liveOnlyRes.json()).dataNotice.dataAvailability.reasonCode, 'live_only_no_hardware');

    // Boutique timezone context is returned properly for store-scoped queries
    const store1Res = await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d&storeId=1`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(store1Res.status, 200);
    const store1Body = await store1Res.json();
    assert.equal(store1Body.timezone.primaryTimezone, 'America/New_York');

    // Product comparison + size, colour & category breakdowns
    const prodRes = await fetch(`${ctx.baseUrl}/api/analytics/products?datePreset=30d&compareIds=1,3`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(prodRes.status, 200);
    const prodBody = await prodRes.json();
    assert.equal(prodBody.comparison.items.length, 2);
    assert.ok(prodBody.breakdowns.sizes.length > 0);
    assert.ok(prodBody.breakdowns.colors.length > 0);
    assert.ok(prodBody.breakdowns.categories.length > 10);

    // Admin can create custom fashion categories and Men's Wear SKUs with duplicate tag EPC protection
    const newCatRes = await fetch(`${ctx.baseUrl}/api/catalog/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ department: 'men', name: 'Knitwear', description: 'Merino and cashmere knits' }),
    });
    assert.equal(newCatRes.status, 201);
    const { category } = await newCatRes.json();

    const dupTagProduct = await fetch(`${ctx.baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({
        sku: 'MEN-KNT-998',
        name: 'Cashmere Mock-Neck Sweater',
        department: 'men',
        category_id: category.id,
        size: 'L',
        color: 'Camel',
        tag_epc: 'E2801170202600000001',
      }),
    });
    assert.equal(dupTagProduct.status, 409);

    const newMenProduct = await fetch(`${ctx.baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({
        sku: 'MEN-KNT-999',
        name: 'Cashmere Crewneck Knit',
        department: 'men',
        category_id: category.id,
        subcategory: 'Fine Gauge Knitwear',
        brand: 'Vance Menswear',
        material: '100% Mongolian Cashmere',
        available_sizes: 'S, M, L, XL',
        size: 'M',
        color: 'Navy',
        unit_price: 340,
        stock_status: 'in_stock',
      }),
    });
    assert.equal(newMenProduct.status, 201);

    // Product CSV Export includes both Men's Wear and Women's Wear
    const csvExport = await fetch(`${ctx.baseUrl}/api/catalog/products/export`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(csvExport.status, 200);
    const csvText = await csvExport.text();
    assert.ok(csvText.includes('MEN-KNT-999'));
    assert.ok(csvText.includes('RP-WMN-0001'));
    assert.ok(csvText.includes('RP-MEN-0001'));

    // Zone intelligence
    const zoneRes = await fetch(`${ctx.baseUrl}/api/analytics/zones?datePreset=30d`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(zoneRes.status, 200);
    const zoneBody = await zoneRes.json();
    assert.ok(zoneBody.zones.length >= 6);

    // Interaction sessions & session detail event timeline
    const interRes = await fetch(`${ctx.baseUrl}/api/analytics/interactions?datePreset=30d&pageSize=10`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(interRes.status, 200);
    const interBody = await interRes.json();
    assert.ok(interBody.sessions.items.length > 0 && interBody.sessions.items.length <= 10);
    const firstSession = interBody.sessions.items[0];
    assert.ok(firstSession.store_code);
    const detailRes = await fetch(`${ctx.baseUrl}/api/analytics/sessions/${firstSession.id}`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.session.id, firstSession.id);
    assert.ok(Array.isArray(detailBody.timeline));
    const missingDetail = await fetch(`${ctx.baseUrl}/api/analytics/sessions/99999999`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(missingDetail.status, 404);

    // 3D Store Digital Twin state
    const twinRes = await fetch(`${ctx.baseUrl}/api/analytics/digital-twin?datePreset=30d`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(twinRes.status, 200);
    const twinBody = await twinRes.json();
    assert.ok(twinBody.store && twinBody.store.id);
    assert.ok(Array.isArray(twinBody.zones) && twinBody.zones.length === 5);
    assert.ok(Array.isArray(twinBody.readers));
    assert.ok(Array.isArray(twinBody.garmentNodes));
    assert.ok(Array.isArray(twinBody.movementArcs));
    assert.ok(zoneBody.summary && typeof zoneBody.summary.totalStores === 'number');
    assert.ok(Array.isArray(zoneBody.stores) && zoneBody.stores.length >= 1);
    assert.ok(Array.isArray(zoneBody.storeReaders));
    assert.ok(Array.isArray(zoneBody.storeDailyTrends));
    assert.ok(Array.isArray(zoneBody.recentActivity));
    assert.equal(
      zoneBody.summary.qualifiedInteractions,
      zoneBody.stores.reduce((acc, s) => acc + Number(s.sessions || 0), 0),
      'Summary qualified interactions must equal sum of store sessions'
    );
    if (zoneBody.transitions.length > 0) {
      assert.ok(zoneBody.transitions[0].direction, 'Transitions must classify movement direction');
    }
  });

  await t.test('Reports export generates valid CSV, Excel (.xlsx), and PDF files and logs audit trail', async () => {
    for (const format of ['csv', 'xlsx', 'pdf']) {
      const res = await fetch(`${ctx.baseUrl}/api/reports/export`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(analyst.jar),
          'X-CSRF-Token': analyst.jar.rfid_csrf,
        },
        body: JSON.stringify({
          reportType: 'product_performance',
          format,
          filters: { datePreset: '30d' },
        }),
      });
      assert.equal(res.status, 200, `Expected 200 for ${format}`);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 100, `Expected non-empty ${format} output`);
      if (format === 'pdf') {
        assert.equal(buf.subarray(0, 4).toString('utf8'), '%PDF');
      }
    }

    const histRes = await fetch(`${ctx.baseUrl}/api/reports/history`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.ok(hist.items.length >= 3);

    const auditRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(auditRes.status, 200);
    const audit = await auditRes.json();
    assert.ok(audit.items.some((a) => a.action === 'report.exported'));
  });
});
