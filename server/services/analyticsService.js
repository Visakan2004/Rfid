import { getSessionizationRules } from './sessionizationService.js';

export function resolveDateRange({ datePreset = '30d', startDate, endDate } = {}) {
  const now = new Date();
  let start;
  let end = new Date(now);

  switch (datePreset) {
    case 'today': {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      break;
    }
    case 'yesterday': {
      const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      start = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), 0, 0, 0, 0));
      end = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), 23, 59, 59, 999));
      break;
    }
    case '7d': {
      start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    }
    case '90d': {
      start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      break;
    }
    case 'this_month': {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      break;
    }
    case 'previous_month': {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0, 0));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
      break;
    }
    case 'custom': {
      const parsedStart = startDate ? new Date(startDate) : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const parsedEnd = endDate ? new Date(endDate) : now;
      start = Number.isNaN(parsedStart.getTime()) ? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) : parsedStart;
      end = Number.isNaN(parsedEnd.getTime()) ? now : parsedEnd;
      if (startDate && String(startDate).length <= 10) {
        start = new Date(`${startDate}T00:00:00.000Z`);
      }
      if (endDate && String(endDate).length <= 10) {
        end = new Date(`${endDate}T23:59:59.999Z`);
      }
      break;
    }
    case '30d':
    default: {
      start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      break;
    }
  }

  const spanMs = Math.max(60 * 1000, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);

  return {
    preset: datePreset,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    prevStartIso: prevStart.toISOString(),
    prevEndIso: prevEnd.toISOString(),
    spanDays: Math.max(1, Math.round(spanMs / (24 * 60 * 60 * 1000))),
  };
}

export function calcGrowthPct(current, previous) {
  if (previous === null || previous === undefined || previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

// SQL filter clause for active Men's & Women's fashion products
const ACTIVE_FASHION_EXISTS = (alias) => `
  EXISTS (
    SELECT 1
    FROM products pr
    WHERE pr.id = ${alias}.product_id
      AND pr.deleted_at IS NULL
  )
`;

export function createAnalyticsService(db) {
  function applyUserStoreScope(queryFilters, authUser) {
    const isScopedRole =
      authUser &&
      !authUser.roleSlugs.includes('super_admin') &&
      !authUser.roleSlugs.includes('analyst') &&
      authUser.assigned_store_id;

    const deptRaw = queryFilters.department ? String(queryFilters.department).trim().toLowerCase() : '';
    const department = deptRaw === 'men' || deptRaw === 'women' ? deptRaw : '';

    return {
      ...queryFilters,
      storeId: isScopedRole ? authUser.assigned_store_id : (queryFilters.storeId ? Number(queryFilters.storeId) : null),
      zoneId: queryFilters.zoneId ? Number(queryFilters.zoneId) : null,
      readerId: queryFilters.readerId ? Number(queryFilters.readerId) : null,
      productId: queryFilters.productId ? Number(queryFilters.productId) : null,
      department,
      categoryId: queryFilters.categoryId ? Number(queryFilters.categoryId) : null,
      subcategory: String(queryFilters.subcategory || queryFilters.dressType || '').trim(),
      dressType: String(queryFilters.dressType || queryFilters.subcategory || '').trim(),
      size: String(queryFilters.size || queryFilters.dressSize || '').trim(),
      dressSize: String(queryFilters.dressSize || queryFilters.size || '').trim(),
      color: String(queryFilters.color || queryFilters.dressColor || '').trim(),
      dressColor: String(queryFilters.dressColor || queryFilters.color || '').trim(),
      dataSource: queryFilters.dataSource || 'all',
    };
  }

  function appendProductAttributeFilters(clauses, params, filters, alias) {
    clauses.push(ACTIVE_FASHION_EXISTS(alias));

    if (filters.department) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND pr.department = ?)`);
      params.push(filters.department);
    }
    if (filters.categoryId) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND pr.category_id = ?)`);
      params.push(filters.categoryId);
    }
    if (filters.subcategory) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND COALESCE(NULLIF(pr.subcategory, ''), pr.dress_type) = ?)`);
      params.push(filters.subcategory);
    }
    if (filters.size) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND COALESCE(pr.size, pr.dress_size) = ?)`);
      params.push(filters.size);
    }
    if (filters.color) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND COALESCE(pr.color, pr.dress_color) = ?)`);
      params.push(filters.color);
    }
  }

  function buildEventWhere(filters, startIso, endIso, alias = 'e') {
    const clauses = [`${alias}.status = 'processed'`, `${alias}.event_timestamp >= ?`, `${alias}.event_timestamp <= ?`];
    const params = [startIso, endIso];

    appendProductAttributeFilters(clauses, params, filters, alias);

    if (filters.storeId) {
      clauses.push(`${alias}.store_id = ?`);
      params.push(filters.storeId);
    }
    if (filters.zoneId) {
      clauses.push(`${alias}.store_zone_id = ?`);
      params.push(filters.zoneId);
    }
    if (filters.readerId) {
      clauses.push(`${alias}.rfid_reader_id = ?`);
      params.push(filters.readerId);
    }
    if (filters.productId) {
      clauses.push(`${alias}.product_id = ?`);
      params.push(filters.productId);
    }
    if (filters.dataSource === 'live') {
      clauses.push(`${alias}.is_simulated = 0`);
    } else if (filters.dataSource === 'simulated') {
      clauses.push(`${alias}.is_simulated = 1`);
    }

    return { where: clauses.join(' AND '), params };
  }

  function buildSessionWhere(filters, startIso, endIso, alias = 's') {
    const clauses = [`${alias}.first_detected_at >= ?`, `${alias}.first_detected_at <= ?`];
    const params = [startIso, endIso];

    appendProductAttributeFilters(clauses, params, filters, alias);

    if (filters.storeId) {
      clauses.push(`${alias}.store_id = ?`);
      params.push(filters.storeId);
    }
    if (filters.zoneId) {
      clauses.push(`${alias}.store_zone_id = ?`);
      params.push(filters.zoneId);
    }
    if (filters.readerId) {
      clauses.push(`${alias}.rfid_reader_id = ?`);
      params.push(filters.readerId);
    }
    if (filters.productId) {
      clauses.push(`${alias}.product_id = ?`);
      params.push(filters.productId);
    }
    if (filters.dataSource === 'live') {
      clauses.push(`${alias}.is_simulated = 0`);
    } else if (filters.dataSource === 'simulated') {
      clauses.push(`${alias}.is_simulated = 1`);
    }

    return { where: clauses.join(' AND '), params };
  }

  function computePeriodMetrics(filters, startIso, endIso) {
    const evW = buildEventWhere(filters, startIso, endIso, 'e');
    const totalDetections = db.prepare(`SELECT COUNT(*) AS cnt FROM rfid_events e WHERE ${evW.where}`).get(...evW.params).cnt;

    const sessW = buildSessionWhere(filters, startIso, endIso, 's');
    const sessAgg = db.prepare(`
      SELECT
        COUNT(*) AS total_sessions,
        COUNT(DISTINCT s.product_id) AS unique_products,
        COALESCE(SUM(s.duration_sec), 0) AS total_duration_sec,
        COALESCE(AVG(s.duration_sec), 0) AS avg_duration_sec,
        COALESCE(MAX(s.duration_sec), 0) AS max_duration_sec,
        SUM(CASE WHEN s.classification = 'short' THEN 1 ELSE 0 END) AS short_count,
        SUM(CASE WHEN s.classification = 'medium' THEN 1 ELSE 0 END) AS medium_count,
        SUM(CASE WHEN s.classification = 'long' THEN 1 ELSE 0 END) AS long_count
      FROM interaction_sessions s
      WHERE ${sessW.where}
    `).get(...sessW.params);

    const repeatStats = db.prepare(`
      SELECT
        COUNT(*) AS active_products,
        SUM(CASE WHEN sess_cnt > 1 THEN 1 ELSE 0 END) AS repeat_products
      FROM (
        SELECT s.product_id, COUNT(*) AS sess_cnt
        FROM interaction_sessions s
        WHERE ${sessW.where}
        GROUP BY s.product_id
      )
    `).get(...sessW.params);

    const repeatRate =
      repeatStats.active_products > 0
        ? Number(((repeatStats.repeat_products / repeatStats.active_products) * 100).toFixed(1))
        : 0;

    const durations = db.prepare(`
      SELECT s.duration_sec
      FROM interaction_sessions s
      WHERE ${sessW.where}
      ORDER BY s.duration_sec ASC
    `).all(...sessW.params).map((r) => r.duration_sec);

    let medianDurationSec = 0;
    if (durations.length > 0) {
      const mid = Math.floor(durations.length / 2);
      medianDurationSec =
        durations.length % 2 === 0
          ? Number(((durations[mid - 1] + durations[mid]) / 2).toFixed(1))
          : Number(durations[mid].toFixed(1));
    }

    const catClauses = ['p.deleted_at IS NULL', 'p.is_active = 1'];
    const catParams = [];
    if (filters.storeId) {
      catClauses.push('p.store_id = ?');
      catParams.push(filters.storeId);
    }
    if (filters.department) {
      catClauses.push('p.department = ?');
      catParams.push(filters.department);
    }
    if (filters.categoryId) {
      catClauses.push('p.category_id = ?');
      catParams.push(filters.categoryId);
    }

    const totalCatalogProducts = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM products p
      WHERE ${catClauses.join(' AND ')}
    `).get(...catParams).cnt;

    const topProduct = db.prepare(`
      SELECT p.id, p.name, p.sku, p.department, c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.image_url, COUNT(*) AS sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${sessW.where}
      GROUP BY p.id
      ORDER BY sessions DESC, p.name ASC
      LIMIT 1
    `).get(...sessW.params);

    return {
      totalDetections,
      totalSessions: sessAgg.total_sessions || 0,
      uniqueProducts: sessAgg.unique_products || 0,
      uniqueDresses: sessAgg.unique_products || 0,
      totalCatalogProducts,
      totalCatalogDresses: totalCatalogProducts,
      totalDurationSec: Number((sessAgg.total_duration_sec || 0).toFixed(1)),
      avgDurationSec: Number((sessAgg.avg_duration_sec || 0).toFixed(1)),
      medianDurationSec,
      maxDurationSec: Number((sessAgg.max_duration_sec || 0).toFixed(1)),
      shortCount: sessAgg.short_count || 0,
      mediumCount: sessAgg.medium_count || 0,
      longCount: sessAgg.long_count || 0,
      repeatInteractionRate: repeatRate,
      repeatDenominator: repeatStats.active_products || 0,
      repeatNumerator: repeatStats.repeat_products || 0,
      mostEngagedProduct: topProduct || null,
      mostEngagedDress: topProduct || null,
    };
  }

  function getExecutiveDashboard(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const range = resolveDateRange(rawFilters);
    const rules = getSessionizationRules(db);

    const current = computePeriodMetrics(filters, range.startIso, range.endIso);
    const previous = computePeriodMetrics(filters, range.prevStartIso, range.prevEndIso);

    // Reader counts
    const rClauses = ['r.deleted_at IS NULL', 'r.is_active = 1'];
    const rParams = [];
    if (filters.storeId) {
      rClauses.push('r.store_id = ?');
      rParams.push(filters.storeId);
    }
    if (filters.zoneId) {
      rClauses.push('r.store_zone_id = ?');
      rParams.push(filters.zoneId);
    }
    if (filters.readerId) {
      rClauses.push('r.id = ?');
      rParams.push(filters.readerId);
    }
    const rWhere = rClauses.join(' AND ');
    const readerRows = db.prepare(`SELECT r.status, COUNT(*) AS cnt FROM rfid_readers r WHERE ${rWhere} GROUP BY r.status`).all(...rParams);
    const readerStatusMap = { online: 0, offline: 0, warning: 0, unknown: 0 };
    for (const row of readerRows) readerStatusMap[row.status] = row.cnt;
    const totalReaders = Object.values(readerStatusMap).reduce((a, b) => a + b, 0);

    const curSessW = buildSessionWhere(filters, range.startIso, range.endIso, 's');
    const prevSessW = buildSessionWhere(filters, range.prevStartIso, range.prevEndIso, 's');

    // Daily, Weekly, Monthly Dress Trends
    const dailyTrend = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket, COUNT(*) AS sessions, ROUND(AVG(s.duration_sec), 1) AS avg_duration
      FROM interaction_sessions s
      WHERE ${curSessW.where}
      GROUP BY bucket
      ORDER BY bucket ASC
    `).all(...curSessW.params);

    const prevDailyTrend = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE ${prevSessW.where}
      GROUP BY bucket
      ORDER BY bucket ASC
    `).all(...prevSessW.params);

    const weeklyTrend = db.prepare(`
      SELECT strftime('%Y-W%W', s.first_detected_at) AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s WHERE ${curSessW.where}
      GROUP BY bucket ORDER BY bucket ASC
    `).all(...curSessW.params);

    const monthlyTrend = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 7) AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s WHERE ${curSessW.where}
      GROUP BY bucket ORDER BY bucket ASC
    `).all(...curSessW.params);

    // Top Fashion Products (up to 42 so Top 5 / Top 10 / Top 20 & gallery work across Men & Women)
    const topProducts = db.prepare(`
      SELECT p.id, p.sku, p.name, p.department, p.brand, p.material, p.available_sizes, p.stock_status,
             c.id AS category_id, c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.unit_price, p.image_url, p.created_at,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY p.id
      ORDER BY sessions DESC, avg_duration_sec DESC
      LIMIT 42
    `).all(...curSessW.params);

    const prevProdMap = new Map(
      db.prepare(`
        SELECT s.product_id, COUNT(*) AS sessions
        FROM interaction_sessions s
        WHERE ${prevSessW.where} AND s.product_id IS NOT NULL
        GROUP BY s.product_id
      `).all(...prevSessW.params).map((r) => [r.product_id, r.sessions])
    );

    const rankedProducts = topProducts.map((d, idx) => {
      const prevSess = prevProdMap.get(d.id) || 0;
      return {
        ...d,
        rank: idx + 1,
        previousSessions: prevSess,
        growthPct: calcGrowthPct(d.sessions, prevSess),
        engagementSharePct: current.totalSessions > 0 ? Number(((d.sessions / current.totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    const categoryDistribution = db.prepare(`
      SELECT c.id AS category_id, c.name AS label, c.department, COUNT(*) AS sessions,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY c.id
      ORDER BY sessions DESC
    `).all(...curSessW.params);

    const dressTypeDistribution = db.prepare(`
      SELECT COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS label, COUNT(*) AS sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY label
      ORDER BY sessions DESC
      LIMIT 12
    `).all(...curSessW.params);

    // Department comparison (respecting non-department filters so comparison stays true when switching date/store)
    const deptBaseFilters = { ...filters, department: '', categoryId: null, subcategory: '', productId: null };
    const menMetrics = computePeriodMetrics({ ...deptBaseFilters, department: 'men' }, range.startIso, range.endIso);
    const womenMetrics = computePeriodMetrics({ ...deptBaseFilters, department: 'women' }, range.startIso, range.endIso);
    const prevMen = computePeriodMetrics({ ...deptBaseFilters, department: 'men' }, range.prevStartIso, range.prevEndIso);
    const prevWomen = computePeriodMetrics({ ...deptBaseFilters, department: 'women' }, range.prevStartIso, range.prevEndIso);
    const deptSessW = buildSessionWhere(deptBaseFilters, range.startIso, range.endIso, 's');

    const deptDailyRaw = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      WHERE ${deptSessW.where}
      GROUP BY bucket
      ORDER BY bucket ASC
    `).all(...deptSessW.params);

    const categoryComparison = db.prepare(`
      SELECT p.department, c.id AS category_id, c.name AS category_name,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${deptSessW.where}
      GROUP BY p.department, c.id
      ORDER BY sessions DESC
    `).all(...deptSessW.params);

    const deptZoneComparison = db.prepare(`
      SELECT z.name AS zone_name, st.name AS store_name,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men_sessions,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women_sessions,
             COUNT(*) AS total_sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = z.store_id
      WHERE ${deptSessW.where}
      GROUP BY z.id
      ORDER BY total_sessions DESC
      LIMIT 10
    `).all(...deptSessW.params);

    const departmentDistribution = [
      { department: 'women', label: "Women's Wear", sessions: womenMetrics.totalSessions, avg_duration_sec: womenMetrics.avgDurationSec },
      { department: 'men', label: "Men's Wear", sessions: menMetrics.totalSessions, avg_duration_sec: menMetrics.avgDurationSec },
    ];

    const weekdayVsWeekend = db.prepare(`
      SELECT CASE WHEN CAST(strftime('%w', s.first_detected_at) AS INTEGER) IN (0, 6) THEN 'Weekend' ELSE 'Weekday' END AS day_type,
             COUNT(*) AS sessions,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      WHERE ${curSessW.where}
      GROUP BY day_type
    `).all(...curSessW.params);

    const readersFleet = db.prepare(`
      SELECT r.id, r.reader_code, r.name, r.status, r.last_heartbeat_at, r.is_live_hardware,
             st.name AS store_name, z.name AS zone_name
      FROM rfid_readers r
      LEFT JOIN stores st ON st.id = r.store_id
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      WHERE ${rWhere}
      ORDER BY CASE r.status WHEN 'offline' THEN 0 WHEN 'warning' THEN 1 WHEN 'unknown' THEN 2 ELSE 3 END, r.reader_code ASC
    `).all(...rParams);

    const productDistribution = rankedProducts.map((d) => ({
      id: d.id,
      name: d.name,
      department: d.department,
      category_name: d.category_name,
      image_url: d.image_url,
      dress_type: d.dress_type,
      subcategory: d.subcategory,
      sessions: d.sessions,
      sharePct: d.engagementSharePct,
    }));

    // Fashion Engagement by Store Zone
    const zonePerformance = db.prepare(`
      SELECT z.id, z.code, z.name, z.zone_type, st.name AS store_name,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = z.store_id
      WHERE ${curSessW.where}
      GROUP BY z.id
      ORDER BY sessions DESC
    `).all(...curSessW.params);

    // Peak Fashion Interaction Hours + Daypart summary
    const rawHours = db.prepare(`
      SELECT CAST(strftime('%H', s.first_detected_at) AS INTEGER) AS hour_utc,
             COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE ${curSessW.where}
      GROUP BY hour_utc
      ORDER BY hour_utc ASC
    `).all(...curSessW.params);
    const hourMap = new Map(rawHours.map((h) => [h.hour_utc, h.sessions]));
    const peakHours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      sessions: hourMap.get(hour) || 0,
    }));

    const dayparts = [
      { label: 'Morning (06:00–11:59)', sessions: peakHours.filter((h) => h.hour >= 6 && h.hour < 12).reduce((a, b) => a + b.sessions, 0) },
      { label: 'Afternoon (12:00–16:59)', sessions: peakHours.filter((h) => h.hour >= 12 && h.hour < 17).reduce((a, b) => a + b.sessions, 0) },
      { label: 'Evening (17:00–22:59)', sessions: peakHours.filter((h) => h.hour >= 17 && h.hour < 23).reduce((a, b) => a + b.sessions, 0) },
    ];

    const insights = generateInsights({
      current,
      previous,
      zonePerformance,
      topProducts,
      peakHours,
      readerStatusMap,
      range,
      menMetrics,
      womenMetrics,
    });

    const simCount = db.prepare(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curSessW.where} AND s.is_simulated = 1`).get(...curSessW.params).cnt;
    const deptScopeLabel = filters.department === 'men' ? "Men's Wear" : filters.department === 'women' ? "Women's Wear" : "Men's & Women's Fashion";

    return {
      range,
      rules,
      departmentComparison: {
        men: { ...menMetrics, previousSessions: prevMen.totalSessions, growthPct: calcGrowthPct(menMetrics.totalSessions, prevMen.totalSessions) },
        women: { ...womenMetrics, previousSessions: prevWomen.totalSessions, growthPct: calcGrowthPct(womenMetrics.totalSessions, prevWomen.totalSessions) },
        dailySeries: deptDailyRaw,
        categoryComparison,
        zoneComparison: deptZoneComparison,
      },
      dataNotice: {
        containsSimulatedData: simCount > 0,
        simulatedSessionsCount: simCount,
        totalSessionsCount: current.totalSessions,
        methodologyNote: `All metrics reflect active ${deptScopeLabel} RFID telemetry. Qualified sessions group consecutive reads using configurable inactivity rules and do not identify individual shoppers.`,
      },
      kpis: [
        {
          id: 'total_detections',
          title: 'Total RFID Detections – Fashion Products',
          value: current.totalDetections,
          previousValue: previous.totalDetections,
          changePct: calcGrowthPct(current.totalDetections, previous.totalDetections),
          unit: 'reads',
          definition: 'Total valid RFID tag detection events mapped to active fashion products.',
        },
        {
          id: 'total_sessions',
          title: 'Total Product Interaction Sessions',
          value: current.totalSessions,
          previousValue: previous.totalSessions,
          changePct: calcGrowthPct(current.totalSessions, previous.totalSessions),
          unit: 'sessions',
          definition: `Qualified garment pickup/interaction sessions (${rules.inactivityTimeoutSec}s inactivity timeout).`,
        },
        {
          id: 'unique_dresses',
          title: 'Unique Products Interacted With',
          value: current.uniqueProducts,
          subValue: `${current.uniqueProducts} of ${current.totalCatalogProducts} active catalog SKUs`,
          previousValue: previous.uniqueProducts,
          changePct: calcGrowthPct(current.uniqueProducts, previous.uniqueProducts),
          unit: 'SKUs',
          definition: 'Distinct fashion SKUs with at least one qualified interaction session in period.',
        },
        {
          id: 'avg_duration',
          title: 'Average Product Interaction Duration',
          value: current.avgDurationSec,
          previousValue: previous.avgDurationSec,
          changePct: calcGrowthPct(current.avgDurationSec, previous.avgDurationSec),
          unit: 'sec',
          subValue: `Median: ${current.medianDurationSec}s • ${current.longCount} deep (>60s)`,
          definition: 'Mean elapsed duration per qualified product interaction session (single-ping pickups count as 0s).',
        },
        {
          id: 'repeat_rate',
          title: 'Repeat Product Interaction Rate',
          value: current.repeatInteractionRate,
          previousValue: previous.totalSessions > 0 ? previous.repeatInteractionRate : null,
          changePct: previous.totalSessions > 0 ? calcGrowthPct(current.repeatInteractionRate, previous.repeatInteractionRate) : null,
          unit: '%',
          subValue: `${current.repeatNumerator} of ${current.repeatDenominator} interacted products`,
          definition: `Share of interacted SKUs (${current.repeatNumerator}/${current.repeatDenominator}) with >1 qualified session in period.`,
        },
        {
          id: 'active_readers',
          title: 'Active RFID Readers',
          value: readerStatusMap.online,
          subValue: `${totalReaders} configured • ${readerStatusMap.warning} warn • ${readerStatusMap.offline} offline`,
          previousValue: null,
          changePct: null,
          unit: 'readers',
          definition: 'RFID readers currently reporting online status across boutique zones.',
        },
      ],
      charts: {
        interactionTrend: {
          daily: dailyTrend,
          previousDaily: prevDailyTrend,
          hasPreviousData: previous.totalSessions > 0 && prevDailyTrend.length > 0,
          weekly: weeklyTrend,
          monthly: monthlyTrend,
        },
        productRanking: rankedProducts,
        dressRanking: rankedProducts,
        productDistribution,
        dressDistribution: productDistribution,
        categoryDistribution,
        departmentDistribution,
        dressTypeDistribution,
        zonePerformance,
        peakHours,
        dayparts,
        weekdayVsWeekend,
        durationSummary: {
          avgSec: current.avgDurationSec,
          medianSec: current.medianDurationSec,
          maxSec: current.maxDurationSec,
        },
        durationDistribution: [
          { label: `Short (0–${rules.shortMaxSec}s)`, key: 'short', count: current.shortCount },
          { label: `Medium (${rules.shortMaxSec + 1}–${rules.mediumMaxSec}s)`, key: 'medium', count: current.mediumCount },
          { label: `Long (>${rules.mediumMaxSec}s)`, key: 'long', count: current.longCount },
        ],
        readerStatus: readerStatusMap,
        readers: readersFleet,
      },
      insights,
    };
  }

  function generateInsights({ current, previous, zonePerformance, topProducts, peakHours, readerStatusMap, range, menMetrics, womenMetrics }) {
    const insights = [];
    if (current.totalSessions === 0) {
      insights.push({
        type: 'empty',
        severity: 'info',
        title: 'No Fashion Interactions in Selected Period',
        summary: `Zero qualified interaction sessions were recorded between ${range.startIso.slice(0, 10)} and ${range.endIso.slice(0, 10)}.`,
        metric: '0 sessions',
      });
      return insights;
    }

    if (menMetrics && womenMetrics && (menMetrics.totalSessions > 0 || womenMetrics.totalSessions > 0)) {
      const totalCombined = Math.max(1, menMetrics.totalSessions + womenMetrics.totalSessions);
      const womenShare = Number(((womenMetrics.totalSessions / totalCombined) * 100).toFixed(1));
      const menShare = Number((100 - womenShare).toFixed(1));
      insights.push({
        type: 'department',
        severity: 'info',
        title: `Department Split: Women's ${womenShare}% vs Men's ${menShare}%`,
        summary: `Women's Wear recorded ${womenMetrics.totalSessions} sessions (${womenMetrics.avgDurationSec}s avg) compared to Men's Wear with ${menMetrics.totalSessions} sessions (${menMetrics.avgDurationSec}s avg).`,
        metric: `${womenMetrics.totalSessions}W / ${menMetrics.totalSessions}M`,
      });
    }

    if (zonePerformance.length > 0) {
      const topZ = zonePerformance[0];
      const share = Number(((topZ.sessions / current.totalSessions) * 100).toFixed(1));
      insights.push({
        type: 'zone',
        severity: 'info',
        title: `Highest Engagement Zone: ${topZ.name}`,
        summary: `${topZ.name} (${topZ.store_name}) captured ${topZ.sessions} fashion sessions (${share}% share) at ${topZ.avg_duration_sec}s avg duration.`,
        metric: `${share}% share`,
      });
    }

    if (topProducts.length > 0) {
      const topD = topProducts[0];
      insights.push({
        type: 'product',
        severity: 'success',
        title: `Most Interacted SKU: ${topD.name}`,
        summary: `${topD.name} (${topD.department === 'men' ? "Men's" : "Women's"} • ${topD.category_name || topD.subcategory || 'Fashion'}, ${topD.size || '-'}) recorded ${topD.sessions} sessions at ${topD.avg_duration_sec}s average engagement.`,
        metric: `${topD.sessions} sessions`,
      });
    }

    const sortedHours = [...peakHours].sort((a, b) => b.sessions - a.sessions);
    if (sortedHours[0]?.sessions > 0) {
      const topHour = sortedHours[0];
      const nextHour = (topHour.hour + 1) % 24;
      insights.push({
        type: 'peak_hour',
        severity: 'info',
        title: `Peak Shopping Hour: ${topHour.label}–${String(nextHour).padStart(2, '0')}:00 UTC`,
        summary: `Customer garment interactions peaked at ${topHour.label} UTC with ${topHour.sessions} qualified sessions over the ${range.spanDays}-day window.`,
        metric: `${topHour.sessions} sessions`,
      });
    }

    const growth = calcGrowthPct(current.totalSessions, previous.totalSessions);
    if (growth !== null) {
      insights.push({
        type: 'trend',
        severity: growth >= 0 ? 'success' : 'warning',
        title: `Fashion Engagement ${growth >= 0 ? 'Up' : 'Down'} ${Math.abs(growth)}% vs Prior Period`,
        summary: `Qualified product sessions moved from ${previous.totalSessions} to ${current.totalSessions} compared to the previous ${range.spanDays}-day period.`,
        metric: `${growth >= 0 ? '+' : ''}${growth}%`,
      });
    }

    if (readerStatusMap.offline > 0) {
      insights.push({
        type: 'hardware',
        severity: 'warning',
        title: `${readerStatusMap.offline} Reader(s) Offline`,
        summary: `Check RFID reader heartbeat connectivity to avoid blind spots in garment zone tracking.`,
        metric: `${readerStatusMap.offline} offline`,
      });
    }

    return insights;
  }

  function getInteractionAnalytics(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const range = resolveDateRange(rawFilters);
    const rules = getSessionizationRules(db);
    const current = computePeriodMetrics(filters, range.startIso, range.endIso);
    const sessW = buildSessionWhere(filters, range.startIso, range.endIso, 's');

    const page = Math.max(1, Number(rawFilters.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(rawFilters.pageSize || 20)));
    const offset = (page - 1) * pageSize;

    const sortMap = {
      first_detected_at: 's.first_detected_at',
      last_detected_at: 's.last_detected_at',
      duration_sec: 's.duration_sec',
      detection_count: 's.detection_count',
    };
    const sortCol = sortMap[rawFilters.sortBy] || 's.first_detected_at';
    const sortDir = String(rawFilters.sortDir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const extraClauses = [sessW.where];
    const extraParams = [...sessW.params];

    if (rawFilters.classification) {
      extraClauses.push('s.classification = ?');
      extraParams.push(rawFilters.classification);
    }
    if (rawFilters.search) {
      const q = `%${String(rawFilters.search).trim()}%`;
      extraClauses.push('(s.session_code LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR t.epc LIKE ? OR z.name LIKE ?)');
      extraParams.push(q, q, q, q, q);
    }

    const fullWhere = extraClauses.join(' AND ');
    const total = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      WHERE ${fullWhere}
    `).get(...extraParams).cnt;

    const sessions = db.prepare(`
      SELECT s.*, p.name AS product_name, p.sku AS product_sku, p.image_url AS product_image_url,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color,
             t.epc AS tag_epc, st.name AS store_name, z.name AS zone_name,
             pz.name AS previous_zone_name, r.reader_code, r.name AS reader_name
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN stores st ON st.id = s.store_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      LEFT JOIN store_zones pz ON pz.id = s.previous_zone_id
      LEFT JOIN rfid_readers r ON r.id = s.rfid_reader_id
      WHERE ${fullWhere}
      ORDER BY ${sortCol} ${sortDir}
      LIMIT ? OFFSET ?
    `).all(...extraParams, pageSize, offset);

    const repeatProducts = db.prepare(`
      SELECT p.id, p.sku, p.name, p.department, c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.image_url,
             COUNT(*) AS session_count,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec,
             SUM(s.detection_count) AS total_detections
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${sessW.where}
      GROUP BY p.id
      HAVING session_count > 1
      ORDER BY session_count DESC
      LIMIT 20
    `).all(...sessW.params);

    const dailyTrends = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 10) AS date,
             COUNT(*) AS sessions,
             COUNT(DISTINCT s.rfid_tag_id) AS active_tags,
             ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      WHERE ${sessW.where}
      GROUP BY date
      ORDER BY date ASC
    `).all(...sessW.params);

    const posWhere = ['purchased_at >= ?', 'purchased_at <= ?'];
    const posParams = [range.startIso, range.endIso];
    if (filters.storeId) {
      posWhere.push('store_id = ?');
      posParams.push(filters.storeId);
    }
    const posPurchases = db.prepare(`SELECT COUNT(*) AS cnt FROM pos_transactions WHERE ${posWhere.join(' AND ')}`).get(...posParams).cnt;
    const deepEngagements = current.mediumCount + current.longCount;

    const funnel = [
      {
        stage: 'Raw Garment RFID Reads',
        count: current.totalDetections,
        basis: 'Observed',
        description: 'Valid RFID detection events recorded for active fashion SKUs.',
      },
      {
        stage: 'Qualified Product Sessions',
        count: current.totalSessions,
        basis: 'Sessionized',
        description: `Reads grouped with ${rules.inactivityTimeoutSec}s timeout & ${rules.duplicateWindowSec}s burst dedup.`,
      },
      {
        stage: 'Sustained Customer Interest',
        count: deepEngagements,
        basis: 'Inferred',
        description: `Garment interactions exceeding ${rules.shortMaxSec}s (medium + long duration).`,
      },
      {
        stage: 'Verified POS Purchases',
        count: posPurchases > 0 ? posPurchases : null,
        basis: posPurchases > 0 ? 'POS Verified' : 'Not Connected',
        description: posPurchases > 0
          ? 'Verified fashion checkout transactions from connected POS data.'
          : 'POS data is not connected. RFID interaction alone does not establish purchase conversion.',
      },
    ];

    return {
      range,
      rules,
      metrics: {
        ...current,
        interactionsPerHour: Number((current.totalSessions / (range.spanDays * 24)).toFixed(2)),
      },
      sessions: {
        items: sessions,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      repeatProducts,
      dailyTrends,
      funnel,
    };
  }

  function getProductIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const range = resolveDateRange(rawFilters);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');
    const prevW = buildSessionWhere(filters, range.prevStartIso, range.prevEndIso, 's');

    const totalSessions = db.prepare(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curW.where}`).get(...curW.params).cnt;

    const prodClauses = [`p.deleted_at IS NULL`];
    const prodParams = [];
    if (filters.storeId) {
      prodClauses.push('p.store_id = ?');
      prodParams.push(filters.storeId);
    }
    if (filters.department) {
      prodClauses.push('p.department = ?');
      prodParams.push(filters.department);
    }
    if (filters.categoryId) {
      prodClauses.push('p.category_id = ?');
      prodParams.push(filters.categoryId);
    }
    if (filters.subcategory) {
      prodClauses.push("COALESCE(NULLIF(p.subcategory, ''), p.dress_type) = ?");
      prodParams.push(filters.subcategory);
    }
    if (filters.size) {
      prodClauses.push('COALESCE(p.size, p.dress_size) = ?');
      prodParams.push(filters.size);
    }
    if (filters.color) {
      prodClauses.push('COALESCE(p.color, p.dress_color) = ?');
      prodParams.push(filters.color);
    }

    const productRows = db.prepare(`
      SELECT p.id, p.sku, p.name, p.unit_price, p.is_active, p.image_url,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             p.brand, p.material, p.available_sizes, p.stock_status,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color,
             c.id AS category_id, c.name AS category_name, st.name AS store_name, z.name AS default_zone_name,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec,
             COALESCE(MAX(s.duration_sec), 0) AS max_duration_sec,
             SUM(CASE WHEN s.classification = 'long' THEN 1 ELSE 0 END) AS long_sessions
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores st ON st.id = p.store_id
      LEFT JOIN store_zones z ON z.id = p.default_zone_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY p.id
      ORDER BY sessions DESC, avg_duration_sec DESC, p.name ASC
    `).all(...curW.params, ...prodParams);

    const prevMap = new Map(
      db.prepare(`
        SELECT s.product_id, COUNT(*) AS sessions
        FROM interaction_sessions s
        WHERE ${prevW.where} AND s.product_id IS NOT NULL
        GROUP BY s.product_id
      `).all(...prevW.params).map((r) => [r.product_id, r.sessions])
    );

    const enriched = productRows.map((row, idx) => {
      const prevSessions = prevMap.get(row.id) || 0;
      const growthPct = calcGrowthPct(row.sessions, prevSessions);
      const sharePct = totalSessions > 0 ? Number(((row.sessions / totalSessions) * 100).toFixed(1)) : 0;
      return {
        ...row,
        rank: idx + 1,
        previousSessions: prevSessions,
        growthPct,
        engagementSharePct: sharePct,
      };
    });

    const departmentBreakdown = db.prepare(`
      SELECT COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             CASE WHEN COALESCE(NULLIF(p.department, ''), c.department, 'women') = 'men' THEN 'Men''s Wear' ELSE 'Women''s Wear' END AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY COALESCE(NULLIF(p.department, ''), c.department, 'women')
      ORDER BY sessions DESC
    `).all(...curW.params, ...prodParams).map((r) => ({
      ...r,
      sharePct: totalSessions > 0 ? Number(((r.sessions / totalSessions) * 100).toFixed(1)) : 0,
    }));

    const categoryBreakdown = db.prepare(`
      SELECT c.id AS category_id, c.department, c.name AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY c.id
      ORDER BY sessions DESC
    `).all(...curW.params, ...prodParams).map((r) => ({
      ...r,
      sharePct: totalSessions > 0 ? Number(((r.sessions / totalSessions) * 100).toFixed(1)) : 0,
    }));

    const sizeBreakdown = db.prepare(`
      SELECT COALESCE(p.size, p.dress_size) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(p.size, p.dress_size) IS NOT NULL AND TRIM(COALESCE(p.size, p.dress_size)) != ''
      GROUP BY label
      ORDER BY sessions DESC
    `).all(...curW.params, ...prodParams).map((r) => ({
      ...r,
      sharePct: totalSessions > 0 ? Number(((r.sessions / totalSessions) * 100).toFixed(1)) : 0,
    }));

    const colorBreakdown = db.prepare(`
      SELECT COALESCE(p.color, p.dress_color) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(p.color, p.dress_color) IS NOT NULL AND TRIM(COALESCE(p.color, p.dress_color)) != ''
      GROUP BY label
      ORDER BY sessions DESC
    `).all(...curW.params, ...prodParams).map((r) => ({
      ...r,
      sharePct: totalSessions > 0 ? Number(((r.sessions / totalSessions) * 100).toFixed(1)) : 0,
    }));

    const typeBreakdown = db.prepare(`
      SELECT COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) IS NOT NULL
      GROUP BY label
      ORDER BY sessions DESC
    `).all(...curW.params, ...prodParams).map((r) => ({
      ...r,
      sharePct: totalSessions > 0 ? Number(((r.sessions / totalSessions) * 100).toFixed(1)) : 0,
    }));

    let comparison = null;
    if (rawFilters.compareIds) {
      const ids = String(rawFilters.compareIds)
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((x) => Number.isFinite(x) && x > 0);
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(',');
        const items = enriched.filter((p) => ids.includes(p.id));
        const trendRows = db.prepare(`
          SELECT s.product_id, substr(s.first_detected_at, 1, 10) AS date, COUNT(*) AS sessions
          FROM interaction_sessions s
          WHERE ${curW.where} AND s.product_id IN (${placeholders})
          GROUP BY s.product_id, date
          ORDER BY date ASC
        `).all(...curW.params, ...ids);
        comparison = { items, trend: trendRows };
      }
    }

    return {
      range,
      rankingCriteria: "Men's & Women's fashion SKUs ranked by qualified interaction sessions in the selected window, with average duration as tie-breaker.",
      totalSessions,
      products: enriched,
      rankings: {
        mostInteracted: enriched.slice(0, 12),
        leastInteracted: [...enriched].sort((a, b) => a.sessions - b.sessions || a.avg_duration_sec - b.avg_duration_sec).slice(0, 12),
        highestGrowth: [...enriched].filter((p) => p.growthPct !== null && p.sessions > 0).sort((a, b) => b.growthPct - a.growthPct).slice(0, 12),
        declining: [...enriched].filter((p) => p.growthPct !== null && p.growthPct < 0).sort((a, b) => a.growthPct - b.growthPct).slice(0, 12),
      },
      breakdowns: {
        departments: departmentBreakdown,
        categories: categoryBreakdown,
        sizes: sizeBreakdown,
        colors: colorBreakdown,
        types: typeBreakdown,
      },
      comparison,
    };
  }

  function getStoreZoneIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const range = resolveDateRange(rawFilters);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');

    const totalSessions = db.prepare(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curW.where}`).get(...curW.params).cnt;
    const activeHours = Math.max(1, range.spanDays * 12);

    const zones = db.prepare(`
      SELECT z.*, st.name AS store_name, st.code AS store_code,
             (SELECT COUNT(*) FROM rfid_readers r WHERE r.store_zone_id = z.id AND r.deleted_at IS NULL AND r.is_active = 1) AS reader_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec
      FROM store_zones z
      JOIN stores st ON st.id = z.store_id
      LEFT JOIN interaction_sessions s ON s.store_zone_id = z.id AND (${curW.where})
      WHERE z.deleted_at IS NULL
        ${filters.storeId ? 'AND z.store_id = ?' : ''}
      GROUP BY z.id
      ORDER BY sessions DESC, z.name ASC
    `).all(...curW.params, ...(filters.storeId ? [filters.storeId] : []));

    const maxSessions = Math.max(1, ...zones.map((z) => z.sessions));
    const enrichedZones = zones.map((z) => {
      const sharePct = totalSessions > 0 ? Number(((z.sessions / totalSessions) * 100).toFixed(1)) : 0;
      const peakHourRow = db.prepare(`
        SELECT CAST(strftime('%H', s.first_detected_at) AS INTEGER) AS hour_utc, COUNT(*) AS cnt
        FROM interaction_sessions s
        WHERE ${curW.where} AND s.store_zone_id = ?
        GROUP BY hour_utc
        ORDER BY cnt DESC
        LIMIT 1
      `).get(...curW.params, z.id);

      const readers = db.prepare(`
        SELECT id, reader_code, name, status, is_live_hardware
        FROM rfid_readers
        WHERE store_zone_id = ? AND deleted_at IS NULL AND is_active = 1
      `).all(z.id);

      return {
        ...z,
        engagementSharePct: sharePct,
        sessionsPerActiveHour: Number((z.sessions / activeHours).toFixed(2)),
        intensityRatio: Number((z.sessions / maxSessions).toFixed(2)),
        peakHour: peakHourRow ? `${String(peakHourRow.hour_utc).padStart(2, '0')}:00 UTC` : 'N/A',
        readers,
      };
    });

    const transitions = db.prepare(`
      SELECT pz.name AS from_zone, z.name AS to_zone, st.name AS store_name, COUNT(*) AS transition_count
      FROM interaction_sessions s
      JOIN store_zones pz ON pz.id = s.previous_zone_id
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = s.store_id
      WHERE ${curW.where} AND s.previous_zone_id IS NOT NULL
      GROUP BY s.previous_zone_id, s.store_zone_id
      ORDER BY transition_count DESC
      LIMIT 20
    `).all(...curW.params);

    return {
      range,
      totalSessions,
      layoutNote: "Zone layout tiles represent an illustrative boutique floor grid scaled by actual Men's & Women's fashion interaction sessions.",
      zones: enrichedZones,
      transitions,
    };
  }

  function getBusinessIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const range = resolveDateRange(rawFilters);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');

    const weekdayVsWeekend = db.prepare(`
      SELECT
        CASE WHEN CAST(strftime('%w', s.first_detected_at) AS INTEGER) IN (0, 6) THEN 'Weekend' ELSE 'Weekday' END AS day_type,
        COUNT(*) AS sessions,
        ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec,
        COUNT(DISTINCT substr(s.first_detected_at, 1, 10)) AS active_days
      FROM interaction_sessions s
      WHERE ${curW.where}
      GROUP BY day_type
    `).all(...curW.params);

    const matrix = db.prepare(`
      SELECT CAST(strftime('%w', s.first_detected_at) AS INTEGER) AS dow,
             CAST(strftime('%H', s.first_detected_at) AS INTEGER) AS hour,
             COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE ${curW.where}
      GROUP BY dow, hour
    `).all(...curW.params);

    const daily = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 10) AS period, COUNT(*) AS sessions, ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY period ORDER BY period ASC
    `).all(...curW.params);

    const weekly = db.prepare(`
      SELECT strftime('%Y-W%W', s.first_detected_at) AS period, COUNT(*) AS sessions, ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY period ORDER BY period ASC
    `).all(...curW.params);

    const monthly = db.prepare(`
      SELECT substr(s.first_detected_at, 1, 7) AS period, COUNT(*) AS sessions, ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY period ORDER BY period ASC
    `).all(...curW.params);

    const storeComparison = db.prepare(`
      SELECT st.id, st.code, st.name,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ROUND(COALESCE(AVG(s.duration_sec), 0), 1) AS avg_duration_sec,
             COUNT(DISTINCT s.product_id) AS active_products,
             COUNT(DISTINCT s.product_id) AS active_dresses
      FROM stores st
      LEFT JOIN interaction_sessions s ON s.store_id = st.id AND (${curW.where})
      WHERE st.deleted_at IS NULL
        ${filters.storeId ? 'AND st.id = ?' : ''}
      GROUP BY st.id
      ORDER BY sessions DESC
    `).all(...curW.params, ...(filters.storeId ? [filters.storeId] : []));

    const executive = getExecutiveDashboard(rawFilters, authUser);

    return {
      range,
      weekdayVsWeekend,
      timeOfDayMatrix: matrix,
      trends: { daily, weekly, monthly },
      storeComparison,
      departmentComparison: executive.departmentComparison,
      peakHours: executive.charts.peakHours,
      dayparts: executive.charts.dayparts,
      insights: executive.insights,
    };
  }

  return {
    applyUserStoreScope,
    getExecutiveDashboard,
    getInteractionAnalytics,
    getProductIntelligence,
    getStoreZoneIntelligence,
    getBusinessIntelligence,
  };
}
