import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { createAnalyticsService } from '../server/services/analyticsService.js';
import { createHardwareUidService } from '../server/services/hardwareUidService.js';

const STORE_ID = 901;
const ADMIN_AUTH_USER = {
  id: 1,
  roleSlugs: ['super_admin'],
  assigned_store_id: null,
};

function createCleanDb() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
}

function seedDeterministicFixture(db) {
  db.prepare(`
    INSERT INTO stores (id, code, name, city, country, timezone, is_active)
    VALUES (?, 'SH-DET-901', 'StyleHub Deterministic', 'Chennai', 'India', 'UTC', 1)
  `).run(STORE_ID);

  db.prepare(`
    INSERT INTO store_zones (id, store_id, code, name, zone_type, department, is_active)
    VALUES
      (901, 901, 'ZD01', 'Women Display', 'display', 'women', 1),
      (902, 901, 'ZD02', 'Men Display', 'display', 'men', 1),
      (903, 901, 'ZD03', 'Kids Display', 'display', 'kids', 1),
      (904, 901, 'ZD10', 'Trial Room', 'fitting_room', '', 1),
      (905, 901, 'ZD11', 'Billing / Checkout', 'checkout', '', 1)
  `).run();

  db.prepare(`
    INSERT INTO product_categories (id, department, name, slug, sort_order, is_active)
    VALUES
      (901, 'women', 'Det Kurtis', 'det-women-kurtis', 1, 1),
      (902, 'men', 'Det Shirts', 'det-men-shirts', 2, 1),
      (903, 'boys', 'Det Kids Tees', 'det-kids-tees', 3, 1),
      (904, 'girls', 'Det Frocks', 'det-girls-frocks', 4, 1),
      (905, 'baby', 'Det Rompers', 'det-baby-rompers', 5, 1)
  `).run();

  // 5 products across all 5 StyleHub departments (women, men, boys, girls, baby)
  // NOTE: Products 903 (boys) and 904 (girls) intentionally share category_id=903 to test cross-demographic double-counting protection
  const products = [
    [901, 'DET-WMN-001', 'Silk Kurti', 'women', 'women', 901, 'Navy', 'M', 2000],
    [902, 'DET-MEN-001', 'Linen Shirt', 'men', 'men', 902, 'White', 'L', 1500],
    [903, 'DET-BOY-001', 'Boys Graphic Tee', 'boys', 'boys', 903, 'Blue', 'S', 800],
    [904, 'DET-GRL-001', 'Girls Floral Frock', 'girls', 'girls', 903, 'Pink', 'S', 1200],
    [905, 'DET-BBY-001', 'Baby Cotton Romper', 'baby', 'baby', 905, 'Yellow', 'XS', 700],
  ];
  const insProd = db.prepare(`
    INSERT INTO products (id, sku, name, department, demographic_group, category_id, color, size, unit_price, selling_price_inr, price_inr, store_id, default_zone_id, is_active, data_source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 901, 901, 1, 'manual')
  `);
  for (const p of products) insProd.run(...p, p[8], p[8]);

  const insTag = db.prepare(`
    INSERT INTO rfid_tags (id, epc, product_id, store_id, status)
    VALUES (?, ?, ?, 901, 'assigned')
  `);
  for (let i = 901; i <= 905; i += 1) {
    insTag.run(i, `EPCDET000000000000000${i}`, i);
  }

  db.prepare(`
    INSERT INTO rfid_readers (id, store_id, store_zone_id, reader_code, name, model, status, pipeline, is_live_hardware, is_active)
    VALUES
      (901, 901, 901, 'DET-VR-01', 'Virtual Reader 1', 'SimUHF', 'simulated', 'synthetic', 0, 1),
      (902, 901, 904, 'Mirror-DET-01', 'Smart Mirror 1', 'Smart Mirror', 'online', 'synthetic', 0, 1)
  `).run();

  // RFID events: 5 processed simulated reads on 2026-12-10, 1 physical read on 2026-12-10, 1 out-of-window on 2026-11-01
  const insEv = db.prepare(`
    INSERT INTO rfid_events (event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code, product_id, store_id, store_zone_id, event_type, status, rssi, event_timestamp, is_simulated, pipeline)
    VALUES (?, ?, ?, 901, 'DET-VR-01', ?, 901, ?, 'detection', 'processed', -55, ?, ?, ?)
  `);
  insEv.run('det-ev-1', 901, 'EPCDET000000000000000901', 901, 901, '2026-12-10T10:00:00.000Z', 1, 'synthetic');
  insEv.run('det-ev-2', 901, 'EPCDET000000000000000901', 901, 901, '2026-12-10T10:00:30.000Z', 1, 'synthetic');
  insEv.run('det-ev-3', 901, 'EPCDET000000000000000901', 901, 901, '2026-12-10T11:00:00.000Z', 1, 'synthetic');
  insEv.run('det-ev-4', 902, 'EPCDET000000000000000902', 902, 902, '2026-12-10T12:00:00.000Z', 1, 'synthetic');
  insEv.run('det-ev-5', 903, 'EPCDET000000000000000903', 903, 903, '2026-12-10T13:00:00.000Z', 1, 'synthetic');
  insEv.run('det-ev-phys', 904, 'EPCDET000000000000000904', 904, 903, '2026-12-10T14:00:00.000Z', 0, 'physical');
  insEv.run('det-ev-old', 905, 'EPCDET000000000000000905', 905, 903, '2026-11-01T10:00:00.000Z', 1, 'synthetic');

  // Interaction sessions inside [2026-12-10, 2026-12-10]:
  //   - Product 901 (women, tag 901): 2 simulated sessions (30s TRIED, 60s SOLD)
  //   - Product 902 (men, tag 902):   1 simulated session (120s TRIED)
  //   - Product 903 (boys, tag 903):  1 simulated session (90s UNCLASSIFIED)
  //   - Product 904 (girls, tag 904): 1 physical session (40s UNCLASSIFIED)
  //   - Product 905 (baby, tag 905):  1 simulated session OUT OF RANGE (2026-11-01)
  const insSess = db.prepare(`
    INSERT INTO interaction_sessions (session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id, first_detected_at, last_detected_at, duration_sec, detection_count, classification, status, outcome, is_qualified, is_simulated, pipeline)
    VALUES (?, ?, ?, 901, ?, 901, ?, ?, ?, ?, ?, 'closed', ?, 1, ?, ?)
  `);
  insSess.run('det-s-1', 901, 901, 904, '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:30.000Z', 30, 2, 'short', 'TRIED', 1, 'synthetic');
  insSess.run('det-s-2', 901, 901, 905, '2026-12-10T11:00:00.000Z', '2026-12-10T11:01:00.000Z', 60, 1, 'medium', 'SOLD', 1, 'synthetic');
  insSess.run('det-s-3', 902, 902, 904, '2026-12-10T12:00:00.000Z', '2026-12-10T12:02:00.000Z', 120, 1, 'long', 'TRIED', 1, 'synthetic');
  insSess.run('det-s-4', 903, 903, 903, '2026-12-10T13:00:00.000Z', '2026-12-10T13:01:30.000Z', 90, 1, 'medium', 'UNCLASSIFIED', 1, 'synthetic');
  insSess.run('det-s-phys', 904, 904, 903, '2026-12-10T14:00:00.000Z', '2026-12-10T14:00:40.000Z', 40, 1, 'medium', 'UNCLASSIFIED', 0, 'physical');
  insSess.run('det-s-old', 905, 905, 903, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:20.000Z', 20, 1, 'short', 'UNCLASSIFIED', 1, 'synthetic');

  // POS transactions (simulated) inside 2026-12-10:
  //   - Product 901 (women): sale +2 units (+4000 INR)
  //   - Product 903 (boys, category 903): sale +1 unit (+800 INR)
  //   - Product 904 (girls, category 903): sale +2 units (+2400 INR), return -1 unit (-1200 INR)
  //   -> Total gross: 5 units / 7200 INR | returned: 1 unit / 1200 INR | net: 4 units / 6000 INR
  const insPos = db.prepare(`
    INSERT INTO pos_transactions (transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount, purchased_at, is_simulated, pipeline, data_source)
    VALUES (?, 901, ?, ?, ?, ?, ?, 1, 'synthetic', 'simulated')
  `);
  insPos.run('DET-TX-1', 901, 901, 2, 4000, '2026-12-10T11:30:00.000Z');
  insPos.run('DET-TX-2', 903, 903, 1, 800, '2026-12-10T13:30:00.000Z');
  insPos.run('DET-TX-3', 904, 904, 2, 2400, '2026-12-10T14:30:00.000Z');
  insPos.run('DET-TX-3-RET', 904, 904, -1, -1200, '2026-12-10T15:00:00.000Z');

  // Smart Mirror session & events (1 in-range, 1 out-of-range)
  db.prepare(`
    INSERT INTO mirror_sessions (id, mirror_session_uid, mirror_reader_id, mirror_code, rfid_tag_id, tag_epc, product_id, store_id, session_start, session_end, duration_sec, is_simulated)
    VALUES
      (901, 'det-ms-1', 902, 'Mirror-DET-01', 901, 'EPCDET000000000000000901', 901, 901, '2026-12-10T10:05:00.000Z', '2026-12-10T10:06:00.000Z', 60, 1),
      (902, 'det-ms-old', 902, 'Mirror-DET-01', 901, 'EPCDET000000000000000901', 901, 901, '2026-11-01T10:05:00.000Z', '2026-11-01T10:06:00.000Z', 60, 1)
  `).run();

  db.prepare(`
    INSERT INTO mirror_events (mirror_event_uid, mirror_session_id, mirror_session_uid, event_timestamp, mirror_reader_id, mirror_code, rfid_tag_id, tag_epc, product_id, event_type, store_id, is_simulated)
    VALUES
      ('det-me-1', 901, 'det-ms-1', '2026-12-10T10:05:10.000Z', 902, 'Mirror-DET-01', 901, 'EPCDET000000000000000901', 901, 'SIZE_SELECTED', 901, 1),
      ('det-me-old', 902, 'det-ms-old', '2026-11-01T10:05:10.000Z', 902, 'Mirror-DET-01', 901, 'EPCDET000000000000000901', 901, 'SIZE_SELECTED', 901, 1)
  `).run();
}

describe('Phase 3: Deterministic Analytics & Data Integrity Suite', () => {
  it('handles empty datasets safely with zero fabricated metrics or division-by-zero errors', async () => {
    const db = createCleanDb();
    try {
      const analytics = createAnalyticsService(db);
      const exec = await analytics.getExecutiveDashboard({ datePreset: '30d' }, ADMIN_AUTH_USER);
      assert.equal(exec.kpis.find((k) => k.id === 'total_detections').value, 0);
      assert.equal(exec.kpis.find((k) => k.id === 'total_sessions').value, 0);
      assert.equal(exec.kpis.find((k) => k.id === 'avg_duration').value, null);
      assert.equal(exec.kpis.find((k) => k.id === 'repeat_rate').value, null);
      assert.equal(exec.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, null);
      assert.equal(exec.dataNotice.dataAvailability.reasonCode, 'no_data');

      const bi = await analytics.getPowerBiWorkspaceData({ datePreset: '30d' }, ADMIN_AUTH_USER);
      assert.equal(bi.summary.totalSessions, 0);
      assert.equal(bi.summary.totalDetections, 0);
      assert.equal(bi.summary.posUnitsSold, null);
      assert.equal(bi.summary.mirrorSessions, null);
    } finally {
      db.close();
    }
  });

  it('computes exact known values for detections vs sessions, duration, repeat rate, rankings, 5 departments, POS net sales, and date boundaries', async () => {
    const db = createCleanDb();
    try {
      seedDeterministicFixture(db);
      const analytics = createAnalyticsService(db);
      const filters = { storeId: STORE_ID, datePreset: 'custom', startDate: '2026-12-10', endDate: '2026-12-10' };

      // 1. All pipelines combined on 2026-12-10: 6 processed reads, 5 sessions (excludes 2026-11-01)
      const execAll = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(execAll.kpis.find((k) => k.id === 'total_detections').value, 6);
      assert.equal(execAll.kpis.find((k) => k.id === 'total_sessions').value, 5);
      // Durations: [30, 40, 60, 90, 120] -> sum 340, avg 68.0, median 60.0
      assert.equal(execAll.kpis.find((k) => k.id === 'avg_duration').value, 68);
      assert.equal(execAll.charts.durationSummary.medianSec, 60);
      // 4 active tags (901,902,903,904), only tag 901 has >1 session -> 1/4 = 25.0%
      assert.equal(execAll.kpis.find((k) => k.id === 'repeat_rate').value, 25);
      // Product ranking: 901 (2 sessions) #1, 902 (1 session, 120s) #2, 903 (1 session, 90s) #3, 904 (1 session, 40s) #4
      assert.equal(execAll.charts.productRanking[0].sku, 'DET-WMN-001');
      assert.equal(execAll.charts.productRanking[0].sessions, 2);
      assert.equal(execAll.charts.productRanking[1].sku, 'DET-MEN-001');
      assert.equal(execAll.charts.productRanking[2].sku, 'DET-BOY-001');
      assert.equal(execAll.charts.productRanking[3].sku, 'DET-GRL-001');

      // 2. All 5 StyleHub departments + consolidated kids
      assert.equal(execAll.departmentComparison.women.totalCatalogProducts, 1);
      assert.equal(execAll.departmentComparison.men.totalCatalogProducts, 1);
      assert.equal(execAll.departmentComparison.boys.totalCatalogProducts, 1);
      assert.equal(execAll.departmentComparison.girls.totalCatalogProducts, 1);
      assert.equal(execAll.departmentComparison.baby.totalCatalogProducts, 1);
      assert.equal(execAll.departmentComparison.kids.totalCatalogProducts, 3);
      assert.equal(execAll.departmentComparison.kids.totalSessions, 2);

      // Filtering by department=kids must NOT corrupt departmentComparison.women/men
      const execKids = await analytics.getExecutiveDashboard({ ...filters, department: 'kids' }, ADMIN_AUTH_USER);
      assert.equal(execKids.kpis.find((k) => k.id === 'total_sessions').value, 2);
      assert.equal(execKids.departmentComparison.women.totalCatalogProducts, 1);
      assert.equal(execKids.departmentComparison.men.totalCatalogProducts, 1);
      assert.equal(execKids.departmentComparison.kids.totalCatalogProducts, 3);

      // 3. Exact POS gross/returned/net sales
      const simPos = execAll.simulatedPosMetrics;
      assert.equal(simPos.unitsSold, 5);
      assert.equal(simPos.returnedUnits, 1);
      assert.equal(simPos.netUnitsSold, 4);
      assert.equal(simPos.grossRevenue, 7200);
      assert.equal(simPos.returnedAmount, 1200);
      assert.equal(simPos.netRevenue, 6000);

      // 4. Try-on conversion (strictly fitting-room sessions: det-s-1 TRIED matches DET-TX-1, det-s-3 TRIED unmatched; checkout det-s-2 SOLD excluded -> 1/2 = 50.0%)
      const conv = execAll.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value;
      assert.equal(conv, 50);

      // 5. Pipeline separation: live-only sees ONLY physical session det-s-phys (1 session, 0 simulated POS)
      const execLive = await analytics.getExecutiveDashboard({ ...filters, dataSource: 'live' }, ADMIN_AUTH_USER);
      assert.equal(execLive.kpis.find((k) => k.id === 'total_sessions').value, 1);
      assert.equal(execLive.kpis.find((k) => k.id === 'total_detections').value, 1);
      assert.equal(execLive.verifiedPosMetrics.available, false);

      // 6. Reversed custom date range reports invalid_date_range
      const badRange = await analytics.getExecutiveDashboard(
        { storeId: STORE_ID, datePreset: 'custom', startDate: '2026-12-20', endDate: '2026-12-10' },
        ADMIN_AUTH_USER
      );
      assert.equal(badRange.dataNotice.dataAvailability.reasonCode, 'invalid_date_range');

      // 7. Power BI Workspace: no cross-demographic double-counting on shared category_id=903 & date-scoped mirror_events
      const bi = await analytics.getPowerBiWorkspaceData(filters, ADMIN_AUTH_USER);
      assert.equal(bi.summary.posGrossUnits, 5);
      assert.equal(bi.summary.posReturnedUnits, 1);
      assert.equal(bi.summary.posUnitsSold, 4);
      assert.equal(bi.summary.posGrossRevenueInr, 7200);
      assert.equal(bi.summary.posReturnedAmountInr, 1200);
      assert.equal(bi.summary.posNetRevenueInr, 6000);
      // Shared category 903 (boys + girls): sum of matrixRows posUnitsSold MUST equal 1 + (2 - 1) = 2 (NOT 4!)
      const cat903Rows = bi.matrixRows.filter((m) => m.categoryId === 903);
      assert.equal(cat903Rows.length, 2);
      assert.equal(cat903Rows.reduce((s, r) => s + r.posUnitsSold, 0), 2);
      assert.equal(cat903Rows.reduce((s, r) => s + r.posRevenueInr, 0), 2000);
      // Date-scoped mirror_events: only 1 SIZE_SELECTED inside 2026-12-10 (excludes 2026-11-01)
      const sm01 = bi.mirrorBreakdown.find((m) => m.mirrorCode === 'Mirror-DET-01');
      assert.ok(sm01);
      assert.equal(sm01.totalSessions, 1);
      assert.equal(sm01.sizeSelections, 1);

      // 8. Interaction Analytics funnel counts distinct POS sales transactions (excludes return DET-TX-3-RET)
      const inter = await analytics.getInteractionAnalytics(filters, ADMIN_AUTH_USER);
      assert.equal(inter.funnel.find((f) => f.stage === 'POS-Confirmed Sales').count, 3);

      // 9. Colour & size preferences match fixture
      const prodIntel = await analytics.getProductIntelligence(filters, ADMIN_AUTH_USER);
      assert.equal(prodIntel.breakdowns.colors.find((c) => c.label === 'Navy').sessions, 2);
      assert.equal(prodIntel.breakdowns.sizes.find((s) => s.label === 'M').sessions, 2);
    } finally {
      db.close();
    }
  });

  it('guarantees assignment scans, heartbeats, cancelled scans, and expired intents create zero interaction sessions', async () => {
    const db = createCleanDb();
    try {
      seedDeterministicFixture(db);
      db.prepare(`
        INSERT INTO users (id, email, username, full_name, password_hash, status)
        VALUES (901, 'det-admin@stylehub.in', 'det_admin', 'Det Admin', 'hash', 'active')
      `).run();
      const insAuthSess = db.prepare(`
        INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at)
        VALUES (?, 901, ?, 'csrf', '2099-01-01T00:00:00.000Z')
      `);
      insAuthSess.run('sess-a', 'tok-a');
      insAuthSess.run('sess-b', 'tok-b');
      insAuthSess.run('sess-c', 'tok-c');

      const beforeCount = Number(db.prepare('SELECT COUNT(*) AS c FROM interaction_sessions').get().c);
      const hw = createHardwareUidService(db, {});

      // Heartbeat
      hw.recordHeartbeat({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -50 });

      // Assignment scan + confirm
      const regIntent = await hw.startScanIntent({ sessionId: 'sess-a', userId: 901, mode: 'register', productId: 901, ttlSec: 60 });
      await hw.processHardwareUidScan({ uid: 'AA11BB22', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: regIntent.intentId });
      await hw.confirmHardwareAssignment({ intentId: regIntent.intentId, productId: 901, uid: 'AA11BB22', sessionId: 'sess-a', userId: 901 });

      // Cancelled scan intent + late scan
      const cancelIntent = await hw.startScanIntent({ sessionId: 'sess-b', userId: 901, mode: 'identify', ttlSec: 60 });
      hw.cancelScanIntent({ intentId: cancelIntent.intentId, sessionId: 'sess-b' });
      const lateCancel = await hw.processHardwareUidScan({ uid: 'AA11BB22', deviceId: 'ESP32-RC522-01', trigger: 'auto' });
      assert.equal(lateCancel.status, 'no_active_intent');

      // Expired scan intent + late scan
      await hw.startScanIntent({ sessionId: 'sess-c', userId: 901, mode: 'identify', ttlSec: 1 });
      await new Promise((r) => setTimeout(r, 1150));
      const lateExp = await hw.processHardwareUidScan({ uid: 'AA11BB22', deviceId: 'ESP32-RC522-01', trigger: 'auto' });
      assert.equal(lateExp.status, 'no_active_intent');

      const afterCount = Number(db.prepare('SELECT COUNT(*) AS c FROM interaction_sessions').get().c);
      assert.equal(afterCount, beforeCount);
    } finally {
      db.close();
    }
  });

  it('computes try-on conversion accurately across all 5 mutually exclusive cases', async () => {
    const db = createCleanDb();
    try {
      seedDeterministicFixture(db);
      // Clear seeded sessions & POS for store 901 to test each case cleanly
      db.prepare('DELETE FROM interaction_sessions WHERE store_id = 901').run();
      db.prepare('DELETE FROM pos_transactions WHERE store_id = 901').run();

      const analytics = createAnalyticsService(db);
      const filters = { storeId: STORE_ID, datePreset: 'custom', startDate: '2026-12-10', endDate: '2026-12-10' };
      const insSess = db.prepare(`
        INSERT INTO interaction_sessions (session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id, first_detected_at, last_detected_at, duration_sec, detection_count, classification, status, outcome, is_qualified, is_simulated, pipeline)
        VALUES (?, ?, ?, 901, ?, 901, ?, ?, 60, 1, 'medium', 'closed', ?, 1, 1, 'synthetic')
      `);
      const insPos = db.prepare(`
        INSERT INTO pos_transactions (transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount, purchased_at, is_simulated, pipeline, data_source)
        VALUES (?, 901, ?, ?, 1, 1000, ?, 1, 'synthetic', 'simulated')
      `);

      // Case 1: Zero eligible sessions -> null
      const c1 = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(c1.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, null);

      // Case 2: Purchased WITHOUT recorded try-on (checkout SOLD only) -> null (excluded from try-on conversion)
      insSess.run('tc-direct-sold', 901, 901, 905, '2026-12-10T10:00:00.000Z', '2026-12-10T10:01:00.000Z', 'SOLD');
      insPos.run('TC-TX-1', 901, 901, '2026-12-10T10:05:00.000Z');
      const c2 = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(c2.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, null);

      // Case 3: Tried but NOT purchased (tag 902 in fitting room 904, no POS) -> 0%
      insSess.run('tc-tried-only', 902, 902, 904, '2026-12-10T11:00:00.000Z', '2026-12-10T11:01:00.000Z', 'TRIED');
      const c3 = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(c3.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, 0);

      // Case 4: Tried AND purchased (tag 903 in fitting room 904, matching POS) -> 1/2 = 50%
      insSess.run('tc-tried-sold', 903, 903, 904, '2026-12-10T12:00:00.000Z', '2026-12-10T12:01:00.000Z', 'TRIED');
      insPos.run('TC-TX-3', 903, 903, '2026-12-10T12:30:00.000Z');
      const c4 = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(c4.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, 50);

      // Case 5: Overlapping checkout SOLD session on tag 903 for same purchase -> must NOT double-count (still 1/2 = 50%)
      insSess.run('tc-overlap-sold', 903, 903, 905, '2026-12-10T12:25:00.000Z', '2026-12-10T12:26:00.000Z', 'SOLD');
      const c5 = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(c5.executiveRateKpis.find((k) => k.id === 'try_on_conversion_rate').value, 50);
    } finally {
      db.close();
    }
  });

  it('ranks Top Five from 7 eligible products with deterministic tie-breaking, physical scan updates, idempotency, and filter scoping', async () => {
    const db = createCleanDb();
    try {
      seedDeterministicFixture(db);
      db.prepare('DELETE FROM interaction_sessions WHERE store_id = 901').run();
      db.prepare(`
        INSERT INTO users (id, email, username, full_name, password_hash, status)
        VALUES (902, 'rank-admin@stylehub.in', 'rank_admin', 'Rank Admin', 'hash', 'active')
      `).run();
      db.prepare(`
        INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at)
        VALUES ('rank-sess', 902, 'rank-tok', 'csrf', '2099-01-01T00:00:00.000Z')
      `).run();

      // Add 2 more products (total 7 products: 901..907)
      const insProd = db.prepare(`
        INSERT INTO products (id, sku, name, department, demographic_group, category_id, color, size, unit_price, selling_price_inr, price_inr, store_id, default_zone_id, is_active, data_source)
        VALUES (?, ?, ?, 'women', 'women', 901, 'Black', 'M', 1000, 1000, 1000, 901, 901, 1, 'manual')
      `);
      insProd.run(906, 'DET-RNK-006', 'Alpha Wrap Dress');
      insProd.run(907, 'DET-RNK-007', 'Zeta Wrap Dress');
      const insTag = db.prepare(`INSERT INTO rfid_tags (id, epc, product_id, store_id, status) VALUES (?, ?, ?, 901, 'assigned')`);
      insTag.run(906, 'EPCDET000000000000000906', 906);
      insTag.run(907, 'EPCDET000000000000000907', 907);

      const insSess = db.prepare(`
        INSERT INTO interaction_sessions (session_code, rfid_tag_id, product_id, store_id, store_zone_id, rfid_reader_id, first_detected_at, last_detected_at, duration_sec, detection_count, classification, status, outcome, is_qualified, is_simulated, pipeline)
        VALUES (?, ?, ?, 901, 901, 901, ?, ?, ?, 1, 'medium', 'closed', 'UNCLASSIFIED', 1, 1, 'synthetic')
      `);
      const ts = '2026-12-10T10:00:00.000Z';
      // Counts: 901=5, 902=4, 903=3 (dur 90), 904=3 (dur 60), 906=2 (dur 60, name 'Alpha'), 907=2 (dur 60, name 'Zeta'), 905=1
      for (let i = 0; i < 5; i += 1) insSess.run(`rk-901-${i}`, 901, 901, ts, ts, 50);
      for (let i = 0; i < 4; i += 1) insSess.run(`rk-902-${i}`, 902, 902, ts, ts, 50);
      for (let i = 0; i < 3; i += 1) insSess.run(`rk-903-${i}`, 903, 903, ts, ts, 90);
      for (let i = 0; i < 3; i += 1) insSess.run(`rk-904-${i}`, 904, 904, ts, ts, 60);
      for (let i = 0; i < 2; i += 1) insSess.run(`rk-906-${i}`, 906, 906, ts, ts, 60);
      for (let i = 0; i < 2; i += 1) insSess.run(`rk-907-${i}`, 907, 907, ts, ts, 60);
      insSess.run('rk-905-0', 905, 905, ts, ts, 30);

      // Out-of-window session for 905 (must NOT affect 2026-12-10 ranking)
      for (let i = 0; i < 10; i += 1) insSess.run(`rk-905-old-${i}`, 905, 905, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z', 30);

      const analytics = createAnalyticsService(db);
      const dayFilters = { storeId: STORE_ID, datePreset: 'custom', startDate: '2026-12-10', endDate: '2026-12-10' };

      const before = await analytics.getExecutiveDashboard(dayFilters, ADMIN_AUTH_USER);
      assert.equal(before.charts.productRanking.length, 7);
      const top5Before = before.charts.productRanking.slice(0, 5);
      assert.equal(top5Before.length, 5);
      assert.deepEqual(
        top5Before.map((p) => p.id),
        [901, 902, 903, 904, 906] // tie-break: 903 beats 904 on duration (90 > 60); 906 beats 907 alphabetically ('Alpha' < 'Zeta')
      );

      // Hardware actions: register UID on 902, heartbeat, cancel, expire -> ranking unchanged
      const hw = createHardwareUidService(db, {});
      hw.recordHeartbeat({ deviceId: 'ESP32-RC522-01', rc522Connected: true, rssi: -55 });
      const reg = await hw.startScanIntent({ sessionId: 'rank-sess', userId: 902, mode: 'register', productId: 902, ttlSec: 60 });
      await hw.processHardwareUidScan({ uid: 'FF00AA11', deviceId: 'ESP32-RC522-01', trigger: 'auto', intentId: reg.intentId });
      await hw.confirmHardwareAssignment({ intentId: reg.intentId, productId: 902, uid: 'FF00AA11', sessionId: 'rank-sess', userId: 902 });

      const cancel = await hw.startScanIntent({ sessionId: 'rank-sess', userId: 902, mode: 'identify', ttlSec: 60 });
      hw.cancelScanIntent({ intentId: cancel.intentId, sessionId: 'rank-sess' });
      await hw.processHardwareUidScan({ uid: 'FF00AA11', deviceId: 'ESP32-RC522-01', trigger: 'auto' });

      await hw.startScanIntent({ sessionId: 'rank-sess', userId: 902, mode: 'identify', ttlSec: 1 });
      await new Promise((r) => setTimeout(r, 1150));
      await hw.processHardwareUidScan({ uid: 'FF00AA11', deviceId: 'ESP32-RC522-01', trigger: 'auto' });

      const afterNoise = await analytics.getExecutiveDashboard(dayFilters, ADMIN_AUTH_USER);
      assert.equal(afterNoise.charts.productRanking.find((p) => p.id === 902).sessions, 4);

      // One valid physical interaction scan on 902 + duplicate retry with same requestId -> 902 increments by EXACTLY 1 (4 -> 5)
      await hw.startScanIntent({ sessionId: 'rank-sess', userId: 902, mode: 'identify', ttlSec: 60 });
      const scanOk = await hw.processHardwareUidScan({ uid: 'FF00AA11', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'rk-dup-1' });
      assert.equal(scanOk.sessionRecorded, true);
      const scanDup = await hw.processHardwareUidScan({ uid: 'FF00AA11', deviceId: 'ESP32-RC522-01', trigger: 'auto', requestId: 'rk-dup-1' });
      assert.equal(scanDup.deduplicated, true);

      const liveFilters = { storeId: STORE_ID, datePreset: '30d', dataSource: 'live' };
      const liveOnly = await analytics.getExecutiveDashboard(liveFilters, ADMIN_AUTH_USER);
      assert.equal(liveOnly.charts.productRanking.length, 1);
      assert.equal(liveOnly.charts.productRanking[0].id, 902);
      assert.equal(liveOnly.charts.productRanking[0].sessions, 1);

      const simOnly = await analytics.getExecutiveDashboard({ ...dayFilters, dataSource: 'simulated' }, ADMIN_AUTH_USER);
      assert.equal(simOnly.charts.productRanking.find((p) => p.id === 902).sessions, 4);
    } finally {
      db.close();
    }
  });

  it('excludes archived products from active catalogues while preserving their historical interactions and POS sales', async () => {
    const db = createCleanDb();
    try {
      seedDeterministicFixture(db);
      // Archive product 901 (which has 2 sessions and +2 units / 4000 INR POS sales on 2026-12-10)
      db.prepare(`UPDATE products SET is_active = 0, deleted_at = '2026-12-15T00:00:00.000Z' WHERE id = 901`).run();

      const analytics = createAnalyticsService(db);
      const filters = { storeId: STORE_ID, datePreset: 'custom', startDate: '2026-12-10', endDate: '2026-12-10' };

      // Excluded from active catalogue counts & Product Intelligence catalog list
      const exec = await analytics.getExecutiveDashboard(filters, ADMIN_AUTH_USER);
      assert.equal(exec.departmentComparison.women.totalCatalogProducts, 0);
      const prodIntel = await analytics.getProductIntelligence(filters, ADMIN_AUTH_USER);
      assert.ok(!prodIntel.products.some((p) => p.id === 901));

      // Historical sessions (all 5) & historical POS sales (5 gross / 1 returned / 4 net / 6000 net INR) MUST remain preserved!
      assert.equal(exec.kpis.find((k) => k.id === 'total_sessions').value, 5);
      assert.equal(exec.simulatedPosMetrics.unitsSold, 5);
      assert.equal(exec.simulatedPosMetrics.netRevenue, 6000);

      const bi = await analytics.getPowerBiWorkspaceData(filters, ADMIN_AUTH_USER);
      assert.equal(bi.summary.totalSessions, 5);
      assert.equal(bi.summary.posUnitsSold, 4);
      assert.equal(bi.summary.posNetRevenueInr, 6000);
    } finally {
      db.close();
    }
  });
});
