import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import {
  ANALYTICS_COLORS,
  CATEGORY_BAR_PALETTE,
  DONUT_COLOR_MAP,
  getCategoryBarColors,
  getCategoryColorHex,
  getDurationBandColors,
  getEngagementColorHex,
  getSizeBarColors,
  getZoneBarColors,
} from '../src/config/chartColors.js';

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

async function setupBiContext() {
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

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@stylehub.in', password: 'Admin@1234' }),
  });
  assert.equal(loginRes.status, 200);
  const jar = parseCookies(loginRes.headers.getSetCookie());

  return {
    db,
    baseUrl,
    jar,
    close: () => new Promise((resolve) => server.close(() => { db.close(); resolve(); })),
  };
}

test('Power BI Interactive Analytics System Suite', async (t) => {
  const ctx = await setupBiContext();
  t.after(() => ctx.close());

  const headers = {
    Cookie: cookieHeader(ctx.jar),
    'X-CSRF-Token': ctx.jar.rfid_csrf,
  };

  await t.test('bi-workspace returns complete analytics structures and applicable filters', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.ok(body.summary);
    assert.equal(typeof body.summary.totalSessions, 'number');
    assert.ok(Array.isArray(body.matrixRows));
    assert.ok(Array.isArray(body.durationHistogram));
    assert.ok(body.durationHistogram.length >= 4);
    assert.ok(Array.isArray(body.scatterProducts));
    assert.ok(Array.isArray(body.zoneHeatmap));
    assert.ok(body.decompositionTree && Array.isArray(body.decompositionTree.children));
    assert.ok(body.applicableFilters);
    assert.ok(Array.isArray(body.applicableFilters.colors));
    assert.ok(Array.isArray(body.applicableFilters.sizes));
    assert.ok(body.applicableFilters.zones.length > 0);
  });

  await t.test('supports single and multi-select filters including consolidated kids demographics', async () => {
    const allRes = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d`, { headers });
    const allBody = await allRes.json();

    const singleRes = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d&departments=women`, { headers });
    assert.equal(singleRes.status, 200);
    const singleBody = await singleRes.json();
    assert.ok(singleBody.summary.totalSessions <= allBody.summary.totalSessions);
    for (const r of singleBody.matrixRows) {
      assert.equal(r.mainDepartment, 'women');
    }

    const multiRes = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d&departments=men,kids`, { headers });
    assert.equal(multiRes.status, 200);
    const multiBody = await multiRes.json();
    for (const r of multiBody.matrixRows) {
      assert.ok(['men', 'kids'].includes(r.mainDepartment), `unexpected department ${r.mainDepartment}`);
    }

    const deviceFiltered = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d&deviceType=rfid_reader&eventType=TRIED`, { headers });
    assert.equal(deviceFiltered.status, 200);
    const devBody = await deviceFiltered.json();
    assert.ok(devBody.summary.totalSessions <= allBody.summary.totalSessions);
  });

  await t.test('cross-filtering by category, zone, and color narrows products accurately', async () => {
    const baseRes = await fetch(`${ctx.baseUrl}/api/analytics/products?datePreset=30d`, { headers });
    assert.equal(baseRes.status, 200);
    const base = await baseRes.json();
    assert.ok(base.products.length > 0);

    const sampleColor = base.products.find((p) => p.color)?.color;
    if (sampleColor) {
      const colRes = await fetch(
        `${ctx.baseUrl}/api/analytics/products?datePreset=30d&colors=${encodeURIComponent(sampleColor)}`,
        { headers }
      );
      assert.equal(colRes.status, 200);
      const colBody = await colRes.json();
      assert.ok(colBody.products.length > 0);
      for (const p of colBody.products) {
        assert.equal(String(p.color).toLowerCase(), String(sampleColor).toLowerCase());
      }
    }
  });

  await t.test('drill-through endpoint supports all 6 entity types and rejects unsupported types', async () => {
    const wsRes = await fetch(`${ctx.baseUrl}/api/analytics/bi-workspace?datePreset=30d`, { headers });
    const ws = await wsRes.json();
    const firstProductId = ws.scatterProducts?.[0]?.id || 1;
    const firstCategoryId = ws.matrixRows?.[0]?.categoryId || 1;
    const firstZoneId = ws.zoneHeatmap?.[0]?.zoneId || 1;

    const checks = [
      ['department', 'women'],
      ['category', String(firstCategoryId)],
      ['product', String(firstProductId)],
      ['zone', String(firstZoneId)],
      ['reader', '1'],
      ['mirror', 'SM-01'],
    ];

    for (const [type, id] of checks) {
      const r = await fetch(`${ctx.baseUrl}/api/analytics/drill/${type}/${encodeURIComponent(id)}?datePreset=30d`, { headers });
      assert.equal(r.status, 200, `Expected 200 for drill/${type}/${id}`);
      const payload = await r.json();
      assert.ok(payload.entity);
      assert.ok(payload.workspace);
      assert.ok(Array.isArray(payload.products));
    }

    const bad = await fetch(`${ctx.baseUrl}/api/analytics/drill/invalid_type/1`, { headers });
    assert.equal(bad.status, 400);
  });

  await t.test('filtered CSV and Excel report exports honor multi-select BI filters', async () => {
    for (const format of ['csv', 'xlsx']) {
      const expRes = await fetch(`${ctx.baseUrl}/api/reports/export`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reportType: 'product_performance',
          format,
          filters: { datePreset: '30d', departments: 'men,women' },
        }),
      });
      assert.equal(expRes.status, 200, `Expected 200 for ${format} export`);
      const buf = Buffer.from(await expRes.arrayBuffer());
      assert.ok(buf.length > 64, `${format} export unexpectedly empty`);
    }
  });

  await t.test('centralized chartColors configuration enforces exact HEX palette and deterministic category/colour mappings', async () => {
    assert.deepEqual(DONUT_COLOR_MAP, {
      black: '#1E52B9',
      lavender: '#2864DD',
      pink: '#5284E7',
      white: '#A1B1BE',
      navy: '#173F91',
      yellow: '#DA911F',
      'sky blue': '#7CA4F1',
      charcoal: '#7C8798',
      olive: '#6B7F45',
      red: '#D64545',
    });
    assert.deepEqual(CATEGORY_BAR_PALETTE, [
      '#2864DD', '#5284E7', '#7CA4F1', '#758DAF', '#1E52B9', '#DA911F', '#15986B', '#A1B1BE',
    ]);
    assert.equal(ANALYTICS_COLORS.primary, '#2864DD');
    assert.equal(ANALYTICS_COLORS.secondary, '#5284E7');
    assert.equal(ANALYTICS_COLORS.success, '#15986B');
    assert.equal(ANALYTICS_COLORS.warning, '#DA911F');
    assert.equal(ANALYTICS_COLORS.error, '#D64545');
    assert.equal(ANALYTICS_COLORS.neutral, '#A1B1BE');
    assert.equal(ANALYTICS_COLORS.smartMirror, '#0E91B2');

    // Deterministic across department prefixes & filtered orderings
    assert.equal(getCategoryColorHex('Kurtis'), getCategoryColorHex("Women's · Kurtis"));
    assert.deepEqual(
      getCategoryBarColors(['Dresses', 'Jeans', 'Kurtis']),
      [getCategoryColorHex('Dresses'), getCategoryColorHex('Jeans'), getCategoryColorHex('Kurtis')]
    );
    assert.equal(getEngagementColorHex('Black'), '#1E52B9');
    assert.equal(getEngagementColorHex('Sky Blue'), '#7CA4F1');
    assert.equal(getEngagementColorHex('Red'), '#D64545');

    // Intra-chart uniqueness across categories, store zones, sizes, and duration bands
    const catSeries = getCategoryBarColors(['Kurtis', 'Kurtas', 'Dresses', 'Frocks', 'Jeans', 'Trousers', 'Shirts', 'Tops', 'Sarees', 'Gowns']);
    assert.equal(new Set(catSeries).size, catSeries.length);

    const zoneSeries = getZoneBarColors(["Men's Wear", "Women's Wear", "Kids' Wear", 'Trial Room', 'Billing / Checkout']);
    assert.equal(new Set(zoneSeries).size, 5);

    const sizeSeries = getSizeBarColors(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size']);
    assert.equal(new Set(sizeSeries).size, sizeSeries.length);

    const durSeries = getDurationBandColors(['0-15s', '16-45s', '46-90s', '91-180s', '180s+']);
    assert.equal(new Set(durSeries).size, durSeries.length);
  });

  await t.test('verifies 5-department catalog counts, bounded tryOnConversionRate, POS net sales, and product dataSource scoping', async () => {
    const execAll = await (await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d`, { headers })).json();
    const convKpi = execAll.kpis?.find((k) => k.id === 'try_on_conversion');
    if (convKpi && convKpi.value !== null && convKpi.value !== undefined) {
      assert.ok(convKpi.value >= 0 && convKpi.value <= 100, `Conversion rate out of bounds: ${convKpi.value}`);
    }

    // POS gross/returned/net consistency
    const simPos = execAll.simulatedPosMetrics;
    if (simPos?.available) {
      assert.equal(simPos.netUnitsSold, simPos.unitsSold - simPos.returnedUnits);
      assert.ok(simPos.grossRevenue >= simPos.netRevenue);
      assert.equal(Number((Math.max(0, simPos.grossRevenue - simPos.returnedAmount)).toFixed(2)), simPos.netRevenue);
    }

    // Consolidated kids department + sub-departments (boys, girls, baby) catalog & tagged counts
    const kidsExec = await (await fetch(`${ctx.baseUrl}/api/analytics/executive?datePreset=30d&department=kids`, { headers })).json();
    assert.ok(kidsExec.departmentComparison.women.totalCatalogProducts > 0);
    assert.ok(kidsExec.departmentComparison.men.totalCatalogProducts > 0);
    assert.equal(
      kidsExec.departmentComparison.kids.totalCatalogProducts,
      kidsExec.departmentComparison.boys.totalCatalogProducts +
        kidsExec.departmentComparison.girls.totalCatalogProducts +
        kidsExec.departmentComparison.baby.totalCatalogProducts
    );

    // Product intelligence respects dataSource=live vs simulated for POS sales
    const prodLive = await (await fetch(`${ctx.baseUrl}/api/analytics/products?datePreset=30d&dataSource=live`, { headers })).json();
    const totalLivePosUnits = prodLive.products.reduce((acc, p) => acc + Number(p.pos_units_sold || 0), 0);
    assert.equal(totalLivePosUnits, 0);
  });
});
