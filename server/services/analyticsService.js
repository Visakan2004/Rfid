import { ensureAsyncDb } from '../db/connection.js';
import { getSessionizationRulesAsync } from './sessionizationService.js';
import { DEPARTMENT_LABELS } from '../utils/catalogueTaxonomy.js';

const FORMATTER_CACHE = new Map();
const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function getSafeTimezone(tz) {
  const candidate = String(tz || '').trim() || 'UTC';
  if (FORMATTER_CACHE.has(candidate)) return candidate;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: candidate,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    FORMATTER_CACHE.set(candidate, fmt);
    return candidate;
  } catch {
    if (!FORMATTER_CACHE.has('UTC')) {
      FORMATTER_CACHE.set('UTC', new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }));
    }
    return 'UTC';
  }
}

export function getZonedParts(dateInput, timeZone = 'UTC') {
  const safeTz = getSafeTimezone(timeZone);
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) {
    return { year: 1970, month: 1, day: 1, dateStr: '1970-01-01', dow: 0, hour: 0, timeZone: safeTz };
  }
  const parts = FORMATTER_CACHE.get(safeTz).formatToParts(dt);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  return {
    year,
    month,
    day,
    dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    dow: WEEKDAY_MAP[map.weekday] ?? dt.getUTCDay(),
    hour,
    timeZone: safeTz,
  };
}

function getTimezoneOffsetMs(utcDate, timeZone) {
  const safeTz = getSafeTimezone(timeZone);
  const parts = FORMATTER_CACHE.get(safeTz).formatToParts(utcDate);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour) % 24,
    Number(map.minute),
    Number(map.second)
  );
  return asUtc - utcDate.getTime();
}

function zonedWallTimeToUtc(year, month, day, h, m, s, ms, timeZone) {
  const guess = new Date(Date.UTC(year, month - 1, day, h, m, s, ms));
  const offset1 = getTimezoneOffsetMs(guess, timeZone);
  const corrected = new Date(guess.getTime() - offset1);
  const offset2 = getTimezoneOffsetMs(corrected, timeZone);
  return offset2 !== offset1 ? new Date(guess.getTime() - offset2) : corrected;
}

export function resolveDateRange({ datePreset = '30d', startDate, endDate } = {}, timeZone = 'UTC') {
  const safeTz = getSafeTimezone(timeZone);
  const now = new Date();
  const nowLocal = getZonedParts(now, safeTz);
  let start;
  let end = new Date(now);
  let invalidRange = false;

  switch (datePreset) {
    case 'today': {
      start = zonedWallTimeToUtc(nowLocal.year, nowLocal.month, nowLocal.day, 0, 0, 0, 0, safeTz);
      end = zonedWallTimeToUtc(nowLocal.year, nowLocal.month, nowLocal.day, 23, 59, 59, 999, safeTz);
      break;
    }
    case 'yesterday': {
      const yAnchor = new Date(Date.UTC(nowLocal.year, nowLocal.month - 1, nowLocal.day) - 24 * 60 * 60 * 1000);
      const yY = yAnchor.getUTCFullYear();
      const yM = yAnchor.getUTCMonth() + 1;
      const yD = yAnchor.getUTCDate();
      start = zonedWallTimeToUtc(yY, yM, yD, 0, 0, 0, 0, safeTz);
      end = zonedWallTimeToUtc(yY, yM, yD, 23, 59, 59, 999, safeTz);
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
      start = zonedWallTimeToUtc(nowLocal.year, nowLocal.month, 1, 0, 0, 0, 0, safeTz);
      break;
    }
    case 'previous_month': {
      const prevLast = new Date(Date.UTC(nowLocal.year, nowLocal.month - 1, 0));
      const pY = prevLast.getUTCFullYear();
      const pM = prevLast.getUTCMonth() + 1;
      const pD = prevLast.getUTCDate();
      start = zonedWallTimeToUtc(pY, pM, 1, 0, 0, 0, 0, safeTz);
      end = zonedWallTimeToUtc(pY, pM, pD, 23, 59, 59, 999, safeTz);
      break;
    }
    case 'custom': {
      const parseDateInput = (val, isEnd) => {
        if (!val) return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(val).trim());
        if (m) {
          return isEnd
            ? zonedWallTimeToUtc(Number(m[1]), Number(m[2]), Number(m[3]), 23, 59, 59, 999, safeTz)
            : zonedWallTimeToUtc(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0, 0, safeTz);
        }
        const dt = new Date(val);
        return Number.isNaN(dt.getTime()) ? null : dt;
      };
      start = parseDateInput(startDate, false) || new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      end = parseDateInput(endDate, true) || now;
      if (start.getTime() > end.getTime()) {
        invalidRange = true;
      }
      break;
    }
    case '30d':
    default: {
      start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      break;
    }
  }

  const spanMs = Math.max(60 * 1000, Math.abs(end.getTime() - start.getTime()));
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);

  return {
    preset: datePreset,
    timeZone: safeTz,
    invalidRange,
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

// SQL filter clause matching rows linked to a product record (preserves archived products for historical analytics)
const ACTIVE_FASHION_EXISTS = (alias) => `
  EXISTS (
    SELECT 1
    FROM products pr
    WHERE pr.id = ${alias}.product_id
  )
`;

export function createAnalyticsService(db) {
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const round1 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 1)` : `ROUND(${expr}, 1)`);
  const round2 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 2)` : `ROUND(${expr}, 2)`);
  const groupConcatDistinct = (expr) =>
    adb.dialect === 'postgres'
      ? `STRING_AGG(DISTINCT (${expr})::text, ',')`
      : `GROUP_CONCAT(DISTINCT ${expr})`;
  const biCache = new Map();

  async function getDbWatermark() {
    try {
      const evMax = Number((await adb.get('SELECT COALESCE(MAX(id), 0) AS m FROM rfid_events'))?.m || 0);
      const sessMax = Number((await adb.get('SELECT COALESCE(MAX(id), 0) AS m FROM interaction_sessions'))?.m || 0);
      const posMax = Number((await adb.get('SELECT COALESCE(MAX(id), 0) AS m FROM pos_transactions'))?.m || 0);
      const mirMax = Number((await adb.get('SELECT COALESCE(MAX(id), 0) AS m FROM mirror_sessions'))?.m || 0);
      return `${evMax}:${sessMax}:${posMax}:${mirMax}`;
    } catch {
      return '0';
    }
  }

  async function withBiCache(prefix, filters, computeFn) {
    const key = `${prefix}:${await getDbWatermark()}:${JSON.stringify(filters)}`;
    const hit = biCache.get(key);
    if (hit && Date.now() - hit.ts < 15000) return hit.value;
    const value = await computeFn();
    biCache.set(key, { ts: Date.now(), value });
    if (biCache.size > 40) {
      const oldestKey = biCache.keys().next().value;
      biCache.delete(oldestKey);
    }
    return value;
  }

  function parseListParam(val, toLower = false) {
    if (val === null || val === undefined || val === '') return [];
    const arr = Array.isArray(val) ? val : String(val).split(',');
    return [...new Set(arr.map((v) => (toLower ? String(v).trim().toLowerCase() : String(v).trim())).filter(Boolean))];
  }

  function parseIdList(singleVal, multiVal) {
    const raw = [...parseListParam(multiVal), ...parseListParam(singleVal)];
    return [...new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  }

  function expandDeptValues(deptList, kidsDemographic = '') {
    const out = new Set();
    for (const d of deptList) {
      if (d === 'kids') {
        if (kidsDemographic) out.add(kidsDemographic);
        else['boys', 'girls', 'baby', 'kids'].forEach((k) => out.add(k));
      } else if (['men', 'women', 'boys', 'girls', 'baby'].includes(d)) {
        out.add(d);
      }
    }
    return [...out];
  }

  function applyUserStoreScope(queryFilters = {}, authUser = null) {
    const isScopedRole =
      authUser &&
      !authUser.roleSlugs.includes('super_admin') &&
      !authUser.roleSlugs.includes('analyst') &&
      authUser.assigned_store_id;

    const ALLOWED_DEPTS = new Set(['men', 'women', 'kids', 'boys', 'girls', 'baby']);
    const rawDeptList = [
      ...parseListParam(queryFilters.departments, true),
      ...parseListParam(queryFilters.department, true),
    ].filter((d) => ALLOWED_DEPTS.has(d));
    const departments = [...new Set(rawDeptList)];
    const department = departments.length === 1 ? departments[0] : (queryFilters.department ? String(queryFilters.department).trim().toLowerCase() : '');
    const safeDepartment = ALLOWED_DEPTS.has(department) ? department : '';

    const demoRaw = queryFilters.demographic ? String(queryFilters.demographic).trim().toLowerCase() : '';
    const kidsDemographic = ['boys', 'girls', 'baby'].includes(demoRaw) ? demoRaw : '';

    const categoryIds = parseIdList(queryFilters.categoryId, queryFilters.categoryIds);
    const zoneIds = parseIdList(queryFilters.zoneId, queryFilters.zoneIds);
    const readerIds = parseIdList(queryFilters.readerId, queryFilters.readerIds);
    const subcategories = [...new Set([
      ...parseListParam(queryFilters.subcategories),
      ...parseListParam(queryFilters.subcategory || queryFilters.dressType),
    ])];
    const sizes = [...new Set([
      ...parseListParam(queryFilters.sizes),
      ...parseListParam(queryFilters.size || queryFilters.dressSize),
    ])];
    const colors = [...new Set([
      ...parseListParam(queryFilters.colors),
      ...parseListParam(queryFilters.color || queryFilters.dressColor),
    ])];

    const rawDev = String(queryFilters.deviceType || 'all').trim().toLowerCase();
    const deviceType = ['reader', 'smart_mirror'].includes(rawDev) ? rawDev : 'all';
    const rawEv = String(queryFilters.eventType || 'all').trim().toLowerCase();
    const eventType = ['detection', 'try_on', 'mirror', 'pos', 'returned'].includes(rawEv) ? rawEv : 'all';

    return {
      ...queryFilters,
      storeId: isScopedRole ? authUser.assigned_store_id : (queryFilters.storeId ? Number(queryFilters.storeId) : null),
      zoneId: zoneIds.length === 1 ? zoneIds[0] : null,
      zoneIds,
      readerId: readerIds.length === 1 ? readerIds[0] : null,
      readerIds,
      productId: queryFilters.productId ? Number(queryFilters.productId) : null,
      department: safeDepartment,
      departments,
      kidsDemographic,
      categoryId: categoryIds.length === 1 ? categoryIds[0] : null,
      categoryIds,
      subcategory: subcategories[0] || '',
      subcategories,
      dressType: subcategories[0] || '',
      size: sizes[0] || '',
      sizes,
      dressSize: sizes[0] || '',
      color: colors[0] || '',
      colors,
      dressColor: colors[0] || '',
      deviceType,
      eventType,
      dataSource: queryFilters.dataSource || 'all',
    };
  }

  function buildProductAttributeSql(filters, pAlias = 'pr') {
    const clauses = [];
    const params = [];
    const depts = filters.departments?.length ? filters.departments : (filters.department ? [filters.department] : []);
    const expandedDepts = expandDeptValues(depts, filters.kidsDemographic);
    if (expandedDepts.length === 1) {
      clauses.push(`COALESCE(${pAlias}.demographic_group, ${pAlias}.department) = ?`);
      params.push(expandedDepts[0]);
    } else if (expandedDepts.length > 1) {
      clauses.push(`COALESCE(${pAlias}.demographic_group, ${pAlias}.department) IN (${expandedDepts.map(() => '?').join(',')})`);
      params.push(...expandedDepts);
    }

    const catIds = filters.categoryIds?.length ? filters.categoryIds : (filters.categoryId ? [filters.categoryId] : []);
    if (catIds.length === 1) {
      clauses.push(`${pAlias}.category_id = ?`);
      params.push(catIds[0]);
    } else if (catIds.length > 1) {
      clauses.push(`${pAlias}.category_id IN (${catIds.map(() => '?').join(',')})`);
      params.push(...catIds);
    }

    const subs = filters.subcategories?.length ? filters.subcategories : (filters.subcategory ? [filters.subcategory] : []);
    if (subs.length === 1) {
      clauses.push(`COALESCE(NULLIF(${pAlias}.subcategory, ''), ${pAlias}.dress_type) = ?`);
      params.push(subs[0]);
    } else if (subs.length > 1) {
      clauses.push(`COALESCE(NULLIF(${pAlias}.subcategory, ''), ${pAlias}.dress_type) IN (${subs.map(() => '?').join(',')})`);
      params.push(...subs);
    }

    const szs = filters.sizes?.length ? filters.sizes : (filters.size ? [filters.size] : []);
    if (szs.length === 1) {
      clauses.push(`COALESCE(${pAlias}.size, ${pAlias}.dress_size) = ?`);
      params.push(szs[0]);
    } else if (szs.length > 1) {
      clauses.push(`COALESCE(${pAlias}.size, ${pAlias}.dress_size) IN (${szs.map(() => '?').join(',')})`);
      params.push(...szs);
    }

    const cols = filters.colors?.length ? filters.colors : (filters.color ? [filters.color] : []);
    if (cols.length === 1) {
      clauses.push(`LOWER(COALESCE(${pAlias}.color, ${pAlias}.dress_color)) = LOWER(?)`);
      params.push(cols[0]);
    } else if (cols.length > 1) {
      clauses.push(`LOWER(COALESCE(${pAlias}.color, ${pAlias}.dress_color)) IN (${cols.map(() => 'LOWER(?)').join(',')})`);
      params.push(...cols);
    }

    return { clauses, params };
  }

  function appendProductAttributeFilters(clauses, params, filters, alias) {
    clauses.push(ACTIVE_FASHION_EXISTS(alias));
    const sub = buildProductAttributeSql(filters, 'pr');
    if (sub.clauses.length > 0) {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND ${sub.clauses.join(' AND ')})`);
      params.push(...sub.params);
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
    if (filters.zoneIds?.length) {
      clauses.push(`${alias}.store_zone_id IN (${filters.zoneIds.map(() => '?').join(',')})`);
      params.push(...filters.zoneIds);
    } else if (filters.zoneId) {
      clauses.push(`${alias}.store_zone_id = ?`);
      params.push(filters.zoneId);
    }
    if (filters.readerIds?.length) {
      clauses.push(`${alias}.rfid_reader_id IN (${filters.readerIds.map(() => '?').join(',')})`);
      params.push(...filters.readerIds);
    } else if (filters.readerId) {
      clauses.push(`${alias}.rfid_reader_id = ?`);
      params.push(filters.readerId);
    }
    if (filters.deviceType === 'smart_mirror') {
      clauses.push(`EXISTS (SELECT 1 FROM rfid_readers r WHERE r.id = ${alias}.rfid_reader_id AND (r.reader_code LIKE 'Mirror%' OR r.model LIKE '%Mirror%'))`);
    } else if (filters.deviceType === 'reader') {
      clauses.push(`EXISTS (SELECT 1 FROM rfid_readers r WHERE r.id = ${alias}.rfid_reader_id AND r.reader_code NOT LIKE 'Mirror%')`);
    }
    if (filters.eventType === 'detection') {
      clauses.push(`(${alias}.raw_event_type IN ('TAG_READ', 'detection') OR ${alias}.event_type IN ('detection', 'entry', 'detected'))`);
    } else if (filters.eventType === 'mirror') {
      clauses.push(`(${alias}.reader_code LIKE 'Mirror%' OR ${alias}.event_type = 'mirror')`);
    }
    if (filters.productId) {
      clauses.push(`${alias}.product_id = ?`);
      params.push(filters.productId);
    }
    if (filters.dataSource === 'live' || filters.dataSource === 'physical') {
      clauses.push(`${alias}.is_simulated = 0`);
    } else if (filters.dataSource === 'simulated') {
      clauses.push(`${alias}.is_simulated = 1`);
    } else if (filters.dataSource === 'imported') {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND pr.data_source = 'imported')`);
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
    if (filters.zoneIds?.length) {
      clauses.push(`${alias}.store_zone_id IN (${filters.zoneIds.map(() => '?').join(',')})`);
      params.push(...filters.zoneIds);
    } else if (filters.zoneId) {
      clauses.push(`${alias}.store_zone_id = ?`);
      params.push(filters.zoneId);
    }
    if (filters.readerIds?.length) {
      clauses.push(`${alias}.rfid_reader_id IN (${filters.readerIds.map(() => '?').join(',')})`);
      params.push(...filters.readerIds);
    } else if (filters.readerId) {
      clauses.push(`${alias}.rfid_reader_id = ?`);
      params.push(filters.readerId);
    }
    if (filters.deviceType === 'smart_mirror') {
      clauses.push(`EXISTS (SELECT 1 FROM store_zones z WHERE z.id = ${alias}.store_zone_id AND z.code = 'Z10')`);
    } else if (filters.deviceType === 'reader') {
      clauses.push(`EXISTS (SELECT 1 FROM rfid_readers r WHERE r.id = ${alias}.rfid_reader_id AND r.reader_code NOT LIKE 'Mirror%')`);
    }
    if (filters.eventType === 'try_on') {
      clauses.push(`${alias}.outcome = 'TRIED'`);
    } else if (filters.eventType === 'pos') {
      clauses.push(`${alias}.outcome = 'SOLD'`);
    } else if (filters.eventType === 'returned') {
      clauses.push(`${alias}.outcome = 'RETURNED'`);
    }
    if (filters.productId) {
      clauses.push(`${alias}.product_id = ?`);
      params.push(filters.productId);
    }
    if (filters.dataSource === 'live' || filters.dataSource === 'physical') {
      clauses.push(`${alias}.is_simulated = 0`);
    } else if (filters.dataSource === 'simulated') {
      clauses.push(`${alias}.is_simulated = 1`);
    } else if (filters.dataSource === 'imported') {
      clauses.push(`EXISTS (SELECT 1 FROM products pr WHERE pr.id = ${alias}.product_id AND pr.data_source = 'imported')`);
    }

    return { where: clauses.join(' AND '), params };
  }

  async function computePeriodMetrics(filters, startIso, endIso) {
    const evW = buildEventWhere(filters, startIso, endIso, 'e');
    const evAgg = await adb.get(`
      SELECT COUNT(*) AS cnt, COUNT(DISTINCT e.tag_epc) AS unique_epcs
      FROM rfid_events e
      WHERE ${evW.where}
    `, evW.params);
    const totalDetections = Number(evAgg?.cnt || 0);
    const uniqueEpcsDetected = Number(evAgg?.unique_epcs || 0);

    const sessW = buildSessionWhere(filters, startIso, endIso, 's');
    const sessAggRaw = await adb.get(`
      SELECT
        COUNT(*) AS total_sessions,
        SUM(CASE WHEN COALESCE(s.is_qualified, 1) = 1 THEN 1 ELSE 0 END) AS qualified_sessions,
        COUNT(DISTINCT s.product_id) AS unique_products,
        COUNT(DISTINCT s.rfid_tag_id) AS unique_tags,
        COALESCE(SUM(s.duration_sec), 0) AS total_duration_sec,
        COALESCE(AVG(s.duration_sec), 0) AS avg_duration_sec,
        COALESCE(MAX(s.duration_sec), 0) AS max_duration_sec,
        SUM(CASE WHEN s.classification = 'short' THEN 1 ELSE 0 END) AS short_count,
        SUM(CASE WHEN s.classification = 'medium' THEN 1 ELSE 0 END) AS medium_count,
        SUM(CASE WHEN s.classification = 'long' THEN 1 ELSE 0 END) AS long_count,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_count,
        SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried_count,
        SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned_count,
        SUM(CASE WHEN COALESCE(s.outcome, 'UNCLASSIFIED') = 'UNCLASSIFIED' THEN 1 ELSE 0 END) AS unclassified_count
      FROM interaction_sessions s
      WHERE ${sessW.where}
    `, sessW.params);
    const sessAgg = {
      total_sessions: Number(sessAggRaw?.total_sessions || 0),
      qualified_sessions: Number(sessAggRaw?.qualified_sessions || 0),
      unique_products: Number(sessAggRaw?.unique_products || 0),
      unique_tags: Number(sessAggRaw?.unique_tags || 0),
      total_duration_sec: Number(sessAggRaw?.total_duration_sec || 0),
      avg_duration_sec: Number(sessAggRaw?.avg_duration_sec || 0),
      max_duration_sec: Number(sessAggRaw?.max_duration_sec || 0),
      short_count: Number(sessAggRaw?.short_count || 0),
      medium_count: Number(sessAggRaw?.medium_count || 0),
      long_count: Number(sessAggRaw?.long_count || 0),
      sold_count: Number(sessAggRaw?.sold_count || 0),
      tried_count: Number(sessAggRaw?.tried_count || 0),
      returned_count: Number(sessAggRaw?.returned_count || 0),
      unclassified_count: Number(sessAggRaw?.unclassified_count || 0),
    };

    const repeatStatsRaw = await adb.get(`
      SELECT
        COUNT(*) AS active_products,
        SUM(CASE WHEN sess_cnt > 1 THEN 1 ELSE 0 END) AS repeat_products
      FROM (
        SELECT s.rfid_tag_id, COUNT(*) AS sess_cnt
        FROM interaction_sessions s
        WHERE ${sessW.where} AND COALESCE(s.is_qualified, 1) = 1
        GROUP BY s.rfid_tag_id
      ) sub
    `, sessW.params);
    const repeatStats = {
      active_products: Number(repeatStatsRaw?.active_products || 0),
      repeat_products: Number(repeatStatsRaw?.repeat_products || 0),
    };

    const repeatRate =
      repeatStats.active_products > 0
        ? Number(((repeatStats.repeat_products / repeatStats.active_products) * 100).toFixed(1))
        : null;

    const durations = (await adb.all(`
      SELECT s.duration_sec
      FROM interaction_sessions s
      WHERE ${sessW.where}
      ORDER BY s.duration_sec ASC
    `, sessW.params)).map((r) => Number(r.duration_sec || 0));

    let medianDurationSec = null;
    if (durations.length > 0) {
      const mid = Math.floor(durations.length / 2);
      medianDurationSec =
        durations.length % 2 === 0
          ? Number(((durations[mid - 1] + durations[mid]) / 2).toFixed(1))
          : Number(durations[mid].toFixed(1));
    }

    const totalSessions = sessAgg.total_sessions || 0;
    const qualifiedSessions = sessAgg.qualified_sessions || 0;
    const avgDurationSec = totalSessions > 0 ? Number((sessAgg.avg_duration_sec || 0).toFixed(1)) : null;

    const catClauses = ['p.deleted_at IS NULL', 'p.is_active = 1'];
    const catParams = [];
    if (filters.storeId) {
      catClauses.push('p.store_id = ?');
      catParams.push(filters.storeId);
    }
    const catAttrSub = buildProductAttributeSql(filters, 'p');
    catClauses.push(...catAttrSub.clauses);
    catParams.push(...catAttrSub.params);

    const totalCatalogProducts = Number((await adb.get(`
      SELECT COUNT(*) AS cnt
      FROM products p
      WHERE ${catClauses.join(' AND ')}
    `, catParams))?.cnt || 0);

    const totalTaggedGarments = Number((await adb.get(`
      SELECT COUNT(DISTINCT t.id) AS cnt
      FROM rfid_tags t
      JOIN products p ON p.id = t.product_id
      WHERE ${catClauses.join(' AND ')} AND t.status = 'assigned'
    `, catParams))?.cnt || 0);

    const topProductRaw = await adb.get(`
      SELECT p.id, p.name, p.sku, p.department, c.name AS category_name,
             COALESCE(NULLIF(p.garment_type, ''), NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.image_url, COUNT(*) AS sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${sessW.where}
      GROUP BY p.id, p.name, p.sku, p.department, c.name, p.garment_type, p.subcategory,
               p.dress_type, p.size, p.dress_size, p.color, p.dress_color, p.image_url
      ORDER BY sessions DESC, p.name ASC
      LIMIT 1
    `, sessW.params);
    const topProduct = topProductRaw ? { ...topProductRaw, sessions: Number(topProductRaw.sessions || 0) } : null;

    return {
      totalDetections,
      totalSessions,
      qualifiedSessions,
      uniqueProducts: sessAgg.unique_products || 0,
      uniqueEpcsDetected: Math.max(uniqueEpcsDetected, sessAgg.unique_tags || 0),
      uniqueDresses: sessAgg.unique_products || 0,
      totalCatalogProducts,
      totalTaggedGarments,
      totalCatalogDresses: totalCatalogProducts,
      totalDurationSec: Number((sessAgg.total_duration_sec || 0).toFixed(1)),
      avgDurationSec,
      medianDurationSec,
      maxDurationSec: totalSessions > 0 ? Number((sessAgg.max_duration_sec || 0).toFixed(1)) : null,
      shortCount: sessAgg.short_count || 0,
      mediumCount: sessAgg.medium_count || 0,
      longCount: sessAgg.long_count || 0,
      soldCount: sessAgg.sold_count || 0,
      triedCount: sessAgg.tried_count || 0,
      returnedCount: sessAgg.returned_count || 0,
      unclassifiedCount: sessAgg.unclassified_count || 0,
      repeatInteractionRate: repeatRate,
      repeatDenominator: repeatStats.active_products || 0,
      repeatNumerator: repeatStats.repeat_products || 0,
      mostEngagedProduct: topProduct || null,
      mostEngagedDress: topProduct || null,
    };
  }

  async function resolveBoutiqueTimezoneContext(filters) {
    if (filters.storeId) {
      const store = await adb.get('SELECT id, name, timezone FROM stores WHERE id = ? AND deleted_at IS NULL', [filters.storeId]);
      const tz = getSafeTimezone(store?.timezone || 'UTC');
      return {
        primaryTimezone: tz,
        label: store?.name ? `${store.name} (${tz})` : tz,
        shortLabel: tz.replace('_', ' '),
        timezones: [tz],
        isMixed: false,
      };
    }
    const activeStores = await adb.all('SELECT id, name, timezone FROM stores WHERE deleted_at IS NULL ORDER BY id ASC');
    const tzList = Array.from(new Set(activeStores.map((s) => getSafeTimezone(s.timezone || 'UTC'))));
    const sysTzRow = await adb.get("SELECT setting_value FROM system_settings WHERE setting_key = 'default_timezone'");
    const fallbackTz = tzList[0] || getSafeTimezone(sysTzRow?.setting_value || 'UTC');
    return {
      primaryTimezone: fallbackTz,
      label: tzList.length <= 1 ? (activeStores[0]?.name ? `${activeStores[0].name} (${fallbackTz})` : fallbackTz) : `Store Local Time (${tzList.join(', ')})`,
      shortLabel: tzList.length <= 1 ? fallbackTz : 'Store Local Time',
      timezones: tzList.length > 0 ? tzList : [fallbackTz],
      isMixed: tzList.length > 1,
    };
  }

  async function computeLocalTemporalStats(whereClause, params) {
    const rows = await adb.all(`
      SELECT s.first_detected_at, s.duration_sec, COALESCE(st.timezone, 'UTC') AS store_timezone
      FROM interaction_sessions s
      LEFT JOIN stores st ON st.id = s.store_id
      WHERE ${whereClause}
    `, params);

    const hourCounts = Array.from({ length: 24 }, () => 0);
    const matrixMap = new Map();
    const dayTypeAcc = {
      Weekday: { sessions: 0, totalDur: 0, dates: new Set() },
      Weekend: { sessions: 0, totalDur: 0, dates: new Set() },
    };

    for (const r of rows) {
      const parts = getZonedParts(r.first_detected_at, r.store_timezone);
      hourCounts[parts.hour] += 1;
      const mKey = `${parts.dow}-${parts.hour}`;
      matrixMap.set(mKey, (matrixMap.get(mKey) || 0) + 1);
      const bucket = parts.dow === 0 || parts.dow === 6 ? dayTypeAcc.Weekend : dayTypeAcc.Weekday;
      bucket.sessions += 1;
      bucket.totalDur += Number(r.duration_sec || 0);
      bucket.dates.add(parts.dateStr);
    }

    const peakHours = hourCounts.map((sessions, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      sessions,
    }));

    const dayparts = [
      { label: 'Morning (06:00–11:59)', sessions: peakHours.filter((h) => h.hour >= 6 && h.hour < 12).reduce((a, b) => a + b.sessions, 0) },
      { label: 'Afternoon (12:00–16:59)', sessions: peakHours.filter((h) => h.hour >= 12 && h.hour < 17).reduce((a, b) => a + b.sessions, 0) },
      { label: 'Evening (17:00–22:59)', sessions: peakHours.filter((h) => h.hour >= 17 && h.hour < 23).reduce((a, b) => a + b.sessions, 0) },
    ];

    const weekdayVsWeekend = ['Weekday', 'Weekend']
      .filter((k) => dayTypeAcc[k].sessions > 0)
      .map((k) => ({
        day_type: k,
        sessions: dayTypeAcc[k].sessions,
        avg_duration_sec: Number((dayTypeAcc[k].totalDur / dayTypeAcc[k].sessions).toFixed(1)),
        active_days: dayTypeAcc[k].dates.size,
      }));

    const timeOfDayMatrix = Array.from(matrixMap.entries()).map(([k, sessions]) => {
      const [dow, hour] = k.split('-').map(Number);
      return { dow, hour, sessions };
    });

    return { peakHours, dayparts, weekdayVsWeekend, timeOfDayMatrix };
  }

  async function getExecutiveDashboard(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const timezone = await resolveBoutiqueTimezoneContext(filters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const rules = await getSessionizationRulesAsync(db);

    const current = await computePeriodMetrics(filters, range.startIso, range.endIso);
    const previous = await computePeriodMetrics(filters, range.prevStartIso, range.prevEndIso);

    const posClauses = ['pt.purchased_at >= ?', 'pt.purchased_at <= ?'];
    const posParams = [range.startIso, range.endIso];
    appendProductAttributeFilters(posClauses, posParams, filters, 'pt');
    if (filters.storeId) {
      posClauses.push('pt.store_id = ?');
      posParams.push(filters.storeId);
    }
    if (filters.dataSource === 'imported') {
      posClauses.push("pt.data_source = 'imported'");
    }
    const posWhere = posClauses.join(' AND ');

    // Strictly separate Verified POS Data (is_simulated = 0) from Simulated POS records
    const verifiedPosRowRaw = await adb.get(`
      SELECT
        COUNT(DISTINCT pt.transaction_ref) AS sales_transactions,
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.quantity) ELSE 0 END), 0) AS returned_units,
        COUNT(DISTINCT CASE WHEN pt.quantity > 0 THEN COALESCE(pt.rfid_tag_id, pt.product_id) ELSE NULL END) AS unique_garments_sold,
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.amount ELSE 0 END), 0) AS total_revenue,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.amount) ELSE 0 END), 0) AS returned_amount,
        SUM(CASE WHEN pt.product_id IS NULL OR pt.rfid_tag_id IS NULL THEN 1 ELSE 0 END) AS unmatched_transactions,
        MAX(pt.purchased_at) AS latest_verified_at
      FROM pos_transactions pt
      WHERE pt.is_simulated = 0 AND ${posWhere}
    `, posParams);
    const verifiedPosRow = {
      sales_transactions: Number(verifiedPosRowRaw?.sales_transactions || 0),
      units_sold: Number(verifiedPosRowRaw?.units_sold || 0),
      returned_units: Number(verifiedPosRowRaw?.returned_units || 0),
      unique_garments_sold: Number(verifiedPosRowRaw?.unique_garments_sold || 0),
      total_revenue: Number(verifiedPosRowRaw?.total_revenue || 0),
      returned_amount: Number(verifiedPosRowRaw?.returned_amount || 0),
      unmatched_transactions: Number(verifiedPosRowRaw?.unmatched_transactions || 0),
      latest_verified_at: verifiedPosRowRaw?.latest_verified_at || null,
    };

    const posLastSyncAt = (await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'pos_last_sync_at'`))?.setting_value || null;
    const posProvider = (await adb.get(`SELECT setting_value FROM system_settings WHERE setting_key = 'pos_provider'`))?.setting_value || 'none';

    const simPosRowRaw = await adb.get(`
      SELECT
        COUNT(*) AS cnt,
        COUNT(DISTINCT CASE WHEN pt.quantity > 0 THEN pt.transaction_ref END) AS sales_transactions,
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.quantity) ELSE 0 END), 0) AS returned_units,
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.amount ELSE 0 END), 0) AS total_revenue,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.amount) ELSE 0 END), 0) AS returned_amount,
        SUM(CASE WHEN pt.data_source = 'imported' THEN 1 ELSE 0 END) AS imported_count
      FROM pos_transactions pt
      WHERE pt.is_simulated = 1 AND ${posWhere}
    `, posParams);
    const simPosRow = {
      cnt: Number(simPosRowRaw?.cnt || 0),
      sales_transactions: Number(simPosRowRaw?.sales_transactions || 0),
      units_sold: Number(simPosRowRaw?.units_sold || 0),
      returned_units: Number(simPosRowRaw?.returned_units || 0),
      total_revenue: Number(simPosRowRaw?.total_revenue || 0),
      returned_amount: Number(simPosRowRaw?.returned_amount || 0),
      imported_count: Number(simPosRowRaw?.imported_count || 0),
    };
    const simPosCount = simPosRow.cnt;

    const prevPosClauses = ['pt.purchased_at >= ?', 'pt.purchased_at <= ?'];
    const prevPosParams = [range.prevStartIso, range.prevEndIso];
    appendProductAttributeFilters(prevPosClauses, prevPosParams, filters, 'pt');
    if (filters.storeId) {
      prevPosClauses.push('pt.store_id = ?');
      prevPosParams.push(filters.storeId);
    }
    if (filters.dataSource === 'imported') {
      prevPosClauses.push("pt.data_source = 'imported'");
    }
    const prevVerifiedPosRowRaw = await adb.get(`
      SELECT
        COUNT(DISTINCT pt.transaction_ref) AS sales_transactions,
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.quantity) ELSE 0 END), 0) AS returned_units
      FROM pos_transactions pt
      WHERE pt.is_simulated = 0 AND ${prevPosClauses.join(' AND ')}
    `, prevPosParams);
    const prevVerifiedPosRow = {
      sales_transactions: Number(prevVerifiedPosRowRaw?.sales_transactions || 0),
      units_sold: Number(prevVerifiedPosRowRaw?.units_sold || 0),
      returned_units: Number(prevVerifiedPosRowRaw?.returned_units || 0),
    };

    const prevSimPosRow = await adb.get(`
      SELECT
        COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.quantity) ELSE 0 END), 0) AS returned_units
      FROM pos_transactions pt
      WHERE pt.is_simulated = 1 AND ${prevPosClauses.join(' AND ')}
    `, prevPosParams);

    const hasVerifiedPos = (verifiedPosRow?.sales_transactions || 0) > 0;
    const hasSimulatedPos = !hasVerifiedPos && (filters.dataSource !== 'live' && filters.dataSource !== 'physical') && (simPosRow?.sales_transactions || 0) > 0;
    const simUnitsSold = simPosRow?.units_sold || 0;
    const simReturnedUnits = simPosRow?.returned_units || 0;
    const simNetUnitsSold = simUnitsSold - simReturnedUnits;
    const simReturnRatePct = simUnitsSold > 0
      ? Number(((simReturnedUnits / simUnitsSold) * 100).toFixed(1))
      : null;

    const simulatedPosMetrics = {
      available: hasSimulatedPos || simPosCount > 0,
      isSynthetic: true,
      sourceLabel: 'SIMULATED_POS (Synthetic)',
      currency: 'INR',
      unitsSold: simUnitsSold,
      salesTransactions: simPosRow?.sales_transactions || 0,
      returnedUnits: simReturnedUnits,
      netUnitsSold: simNetUnitsSold,
      returnRatePct: simReturnRatePct,
      totalRevenue: Number((simPosRow?.total_revenue || 0).toFixed(2)),
      grossRevenue: Number((simPosRow?.total_revenue || 0).toFixed(2)),
      returnedAmount: Number((simPosRow?.returned_amount || 0).toFixed(2)),
      netRevenue: Number(Math.max(0, (simPosRow?.total_revenue || 0) - (simPosRow?.returned_amount || 0)).toFixed(2)),
      importedRowsCount: simPosRow?.imported_count || 0,
    };
    const verifiedUnitsSold = verifiedPosRow?.units_sold || 0;
    const verifiedReturnedUnits = verifiedPosRow?.returned_units || 0;
    const verifiedNetUnitsSold = verifiedUnitsSold - verifiedReturnedUnits;
    const verifiedReturnRatePct = verifiedUnitsSold > 0
      ? Number(((verifiedReturnedUnits / verifiedUnitsSold) * 100).toFixed(1))
      : null;

    const prevVerifiedUnitsSold = prevVerifiedPosRow?.units_sold || 0;
    const prevVerifiedReturnedUnits = prevVerifiedPosRow?.returned_units || 0;
    const prevVerifiedNetUnitsSold = prevVerifiedUnitsSold - prevVerifiedReturnedUnits;

    const verifiedPosMetrics = {
      available: hasVerifiedPos,
      unitsSold: hasVerifiedPos ? verifiedUnitsSold : null,
      salesTransactions: hasVerifiedPos ? (verifiedPosRow?.sales_transactions || 0) : null,
      uniqueGarmentsSold: hasVerifiedPos ? (verifiedPosRow?.unique_garments_sold || 0) : null,
      totalRevenue: hasVerifiedPos ? Number((verifiedPosRow?.total_revenue || 0).toFixed(2)) : null,
      grossRevenue: hasVerifiedPos ? Number((verifiedPosRow?.total_revenue || 0).toFixed(2)) : null,
      returnedAmount: hasVerifiedPos ? Number((verifiedPosRow?.returned_amount || 0).toFixed(2)) : null,
      netRevenue: hasVerifiedPos ? Number(Math.max(0, (verifiedPosRow?.total_revenue || 0) - (verifiedPosRow?.returned_amount || 0)).toFixed(2)) : null,
      returnedUnits: hasVerifiedPos ? verifiedReturnedUnits : null,
      netUnitsSold: hasVerifiedPos ? verifiedNetUnitsSold : null,
      returnRatePct: hasVerifiedPos ? verifiedReturnRatePct : null,
      unmatchedTransactions: verifiedPosRow?.unmatched_transactions || 0,
      latestVerifiedAt: verifiedPosRow?.latest_verified_at || null,
      posLastSyncAt,
      posProvider,
      simulatedPosCount: simPosCount,
    };

    // Try-on Conversion Rate: mutually exclusive fitting-room sessions matched to a subsequent POS sale
    // Excludes direct-rack/checkout SOLD sessions that had no fitting-room try-on; numerator is strictly a subset of denominator.
    let tryOnConversionRate = null;
    let prevTryOnConversionRate = null;
    let matchedFittingSessions = 0;
    let qualifiedFittingSessions = 0;
    if (hasVerifiedPos || hasSimulatedPos) {
      const curSessInfo = buildSessionWhere(filters, range.startIso, range.endIso, 's');
      const tryOnScopeSql = `(
        s.outcome = 'TRIED'
        OR (
          s.outcome = 'SOLD'
          AND EXISTS (
            SELECT 1 FROM store_zones z
            WHERE z.id = s.store_zone_id AND z.zone_type = 'fitting_room'
          )
        )
      )`;
      const convAgg = await adb.get(`
        SELECT
          COUNT(DISTINCT s.id) AS eligible_sessions,
          COUNT(DISTINCT CASE
            WHEN s.rfid_tag_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM pos_transactions pt
              WHERE pt.is_simulated = ? AND pt.quantity > 0 AND pt.rfid_tag_id = s.rfid_tag_id
                AND pt.purchased_at >= s.first_detected_at
            ) THEN s.id
            ELSE NULL
          END) AS matched_sessions
        FROM interaction_sessions s
        WHERE ${curSessInfo.where}
          AND ${tryOnScopeSql}
      `, [hasVerifiedPos ? 0 : 1, ...curSessInfo.params]);
      qualifiedFittingSessions = Number(convAgg?.eligible_sessions || 0);
      matchedFittingSessions = Number(convAgg?.matched_sessions || 0);
      if (qualifiedFittingSessions > 0) {
        tryOnConversionRate = Number(((matchedFittingSessions / qualifiedFittingSessions) * 100).toFixed(1));
      }
    }

    // Sell-through Rate: Net Units Sold / Opening Sellable Inventory * 100
    const sellThroughRate = hasVerifiedPos && current.totalTaggedGarments > 0
      ? Number(Math.min(100, Math.max(0, (verifiedNetUnitsSold / current.totalTaggedGarments) * 100)).toFixed(1))
      : hasSimulatedPos && current.totalTaggedGarments > 0
        ? Number(Math.min(100, Math.max(0, (Math.max(0, simNetUnitsSold) / current.totalTaggedGarments) * 100)).toFixed(1))
        : null;
    const prevSellThroughRate = prevVerifiedUnitsSold > 0 && current.totalTaggedGarments > 0
      ? Number(Math.min(100, Math.max(0, (prevVerifiedNetUnitsSold / current.totalTaggedGarments) * 100)).toFixed(1))
      : null;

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
    const readerRows = await adb.all(`SELECT r.status, COUNT(*) AS cnt FROM rfid_readers r WHERE ${rWhere} GROUP BY r.status`, rParams);
    const readerStatusMap = { online: 0, offline: 0, disconnected: 0, warning: 0, unknown: 0, simulated: 0 };
    for (const row of readerRows) readerStatusMap[row.status] = Number(row.cnt || 0);
    const totalReaders = Object.values(readerStatusMap).reduce((a, b) => a + b, 0);

    const curSessW = buildSessionWhere(filters, range.startIso, range.endIso, 's');
    const prevSessW = buildSessionWhere(filters, range.prevStartIso, range.prevEndIso, 's');

    // Daily, Weekly, Monthly Dress Trends (including Sales & Try-on counts)
    const dailyTrend = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket,
             COUNT(*) AS sessions,
             SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold,
             SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried,
             ${round1('AVG(s.duration_sec)')} AS avg_duration
      FROM interaction_sessions s
      WHERE ${curSessW.where}
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY bucket ASC
    `, curSessW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      sold: Number(r.sold || 0),
      tried: Number(r.tried || 0),
      avg_duration: Number(r.avg_duration || 0),
    }));

    const prevDailyTrend = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s
      WHERE ${prevSessW.where}
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY bucket ASC
    `, prevSessW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const weekExpr = adb.dialect === 'postgres'
      ? `to_char(s.first_detected_at::timestamptz, 'IYYY-"W"IW')`
      : `strftime('%Y-W%W', s.first_detected_at)`;
    const weeklyTrend = (await adb.all(`
      SELECT ${weekExpr} AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s WHERE ${curSessW.where}
      GROUP BY ${weekExpr} ORDER BY bucket ASC
    `, curSessW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const monthlyTrend = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 7) AS bucket, COUNT(*) AS sessions
      FROM interaction_sessions s WHERE ${curSessW.where}
      GROUP BY substr(s.first_detected_at, 1, 7) ORDER BY bucket ASC
    `, curSessW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    // Top Fashion Products (up to 42 so Top 5 / Top 10 / Top 20 & gallery work across Men & Women)
    const topProducts = (await adb.all(`
      SELECT p.id, p.sku, p.name, p.department, p.brand, p.material, p.available_sizes, p.stock_status,
             c.id AS category_id, c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.unit_price, p.image_url, p.created_at,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY p.id, p.sku, p.name, p.department, p.brand, p.material, p.available_sizes, p.stock_status,
               c.id, c.name, p.subcategory, p.dress_type, p.size, p.dress_size, p.color, p.dress_color,
               p.unit_price, p.image_url, p.created_at
      ORDER BY sessions DESC, avg_duration_sec DESC, p.name ASC, p.id ASC
      LIMIT 42
    `, curSessW.params)).map((r) => ({
      ...r,
      unit_price: Number(r.unit_price || 0),
      sessions: Number(r.sessions || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    const prevProdMap = new Map(
      (await adb.all(`
        SELECT s.product_id, COUNT(*) AS sessions
        FROM interaction_sessions s
        WHERE ${prevSessW.where} AND s.product_id IS NOT NULL
        GROUP BY s.product_id
      `, prevSessW.params)).map((r) => [r.product_id, Number(r.sessions || 0)])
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

    const categoryDistribution = (await adb.all(`
      SELECT c.id AS category_id, c.name AS label, c.department, COUNT(*) AS sessions,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY c.id, c.name, c.department
      ORDER BY sessions DESC
    `, curSessW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    const dressTypeDistribution = (await adb.all(`
      SELECT COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS label, COUNT(*) AS sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${curSessW.where}
      GROUP BY COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name)
      ORDER BY sessions DESC
      LIMIT 12
    `, curSessW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    // Department comparison across consolidated Men's, Women's & Kids' Wear + internal Boys/Girls/Baby breakdown
    const deptBaseFilters = { ...filters, department: '', departments: [], kidsDemographic: '', categoryId: null, categoryIds: [], subcategory: '', subcategories: [], productId: null };
    const [
      menMetrics, womenMetrics, kidsMetrics, boysMetrics, girlsMetrics, babyMetrics,
      prevMen, prevWomen, prevKids, prevBoys, prevGirls, prevBaby,
    ] = await Promise.all([
      computePeriodMetrics({ ...deptBaseFilters, department: 'men' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'women' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'kids' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'boys' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'girls' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'baby' }, range.startIso, range.endIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'men' }, range.prevStartIso, range.prevEndIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'women' }, range.prevStartIso, range.prevEndIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'kids' }, range.prevStartIso, range.prevEndIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'boys' }, range.prevStartIso, range.prevEndIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'girls' }, range.prevStartIso, range.prevEndIso),
      computePeriodMetrics({ ...deptBaseFilters, department: 'baby' }, range.prevStartIso, range.prevEndIso),
    ]);
    const deptSessW = buildSessionWhere(deptBaseFilters, range.startIso, range.endIso, 's');

    const deptDailyRaw = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS bucket,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women,
             SUM(CASE WHEN p.department IN ('boys', 'girls', 'baby', 'kids') THEN 1 ELSE 0 END) AS kids,
             SUM(CASE WHEN p.department = 'boys' THEN 1 ELSE 0 END) AS boys,
             SUM(CASE WHEN p.department = 'girls' THEN 1 ELSE 0 END) AS girls,
             SUM(CASE WHEN p.department = 'baby' THEN 1 ELSE 0 END) AS baby
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      WHERE ${deptSessW.where}
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY bucket ASC
    `, deptSessW.params)).map((r) => ({
      bucket: r.bucket,
      men: Number(r.men || 0),
      women: Number(r.women || 0),
      kids: Number(r.kids || 0),
      boys: Number(r.boys || 0),
      girls: Number(r.girls || 0),
      baby: Number(r.baby || 0),
    }));

    const categoryComparison = (await adb.all(`
      SELECT CASE WHEN p.department IN ('boys', 'girls', 'baby') THEN 'kids' ELSE p.department END AS main_department,
             p.department, c.id AS category_id, c.name AS category_name,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${deptSessW.where}
      GROUP BY p.department, c.id, c.name
      ORDER BY sessions DESC
    `, deptSessW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    const deptZoneComparison = (await adb.all(`
      SELECT z.name AS zone_name, st.name AS store_name,
             SUM(CASE WHEN p.department = 'men' THEN 1 ELSE 0 END) AS men_sessions,
             SUM(CASE WHEN p.department = 'women' THEN 1 ELSE 0 END) AS women_sessions,
             SUM(CASE WHEN p.department IN ('boys', 'girls', 'baby', 'kids') THEN 1 ELSE 0 END) AS kids_sessions,
             SUM(CASE WHEN p.department = 'boys' THEN 1 ELSE 0 END) AS boys_sessions,
             SUM(CASE WHEN p.department = 'girls' THEN 1 ELSE 0 END) AS girls_sessions,
             SUM(CASE WHEN p.department = 'baby' THEN 1 ELSE 0 END) AS baby_sessions,
             COUNT(*) AS total_sessions
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = z.store_id
      WHERE ${deptSessW.where}
      GROUP BY z.id, z.name, st.name
      ORDER BY total_sessions DESC
      LIMIT 12
    `, deptSessW.params)).map((r) => ({
      ...r,
      men_sessions: Number(r.men_sessions || 0),
      women_sessions: Number(r.women_sessions || 0),
      kids_sessions: Number(r.kids_sessions || 0),
      boys_sessions: Number(r.boys_sessions || 0),
      girls_sessions: Number(r.girls_sessions || 0),
      baby_sessions: Number(r.baby_sessions || 0),
      total_sessions: Number(r.total_sessions || 0),
    }));

    const departmentDistribution = [
      { department: 'women', label: "Women's Wear", sessions: womenMetrics.totalSessions, avg_duration_sec: womenMetrics.avgDurationSec },
      { department: 'men', label: "Men's Wear", sessions: menMetrics.totalSessions, avg_duration_sec: menMetrics.avgDurationSec },
      { department: 'kids', label: "Kids' Wear", sessions: kidsMetrics.totalSessions, avg_duration_sec: kidsMetrics.avgDurationSec },
    ];

    const readersFleet = (await adb.all(`
      SELECT r.id, r.reader_code, r.name, r.status, r.pipeline, r.integration_mode, r.last_heartbeat_at, r.last_event_at, r.is_live_hardware,
             st.name AS store_name, z.name AS zone_name, z.code AS zone_code,
             COUNT(DISTINCT CASE WHEN e.status = 'processed' THEN e.tag_epc ELSE NULL END) AS epc_read_volume,
             SUM(CASE WHEN e.status = 'processed' THEN 1 ELSE 0 END) AS processed_reads,
             SUM(CASE WHEN e.status IN ('error', 'ignored') THEN 1 ELSE 0 END) AS missed_reads,
             SUM(CASE WHEN e.status = 'duplicate' THEN 1 ELSE 0 END) AS duplicate_reads,
             ${round1("AVG(CASE WHEN e.status = 'processed' AND e.rssi IS NOT NULL THEN e.rssi ELSE NULL END)")} AS avg_rssi
      FROM rfid_readers r
      LEFT JOIN stores st ON st.id = r.store_id
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      LEFT JOIN rfid_events e ON e.rfid_reader_id = r.id
      WHERE ${rWhere}
      GROUP BY r.id, r.reader_code, r.name, r.status, r.pipeline, r.integration_mode, r.last_heartbeat_at, r.last_event_at, r.is_live_hardware, st.name, z.name, z.code
      ORDER BY r.is_live_hardware DESC, CASE r.status WHEN 'offline' THEN 0 WHEN 'disconnected' THEN 1 WHEN 'warning' THEN 2 WHEN 'unknown' THEN 3 WHEN 'simulated' THEN 4 ELSE 5 END, r.reader_code ASC
    `, rParams)).map((r) => ({
      ...r,
      epc_read_volume: Number(r.epc_read_volume || 0),
      processed_reads: Number(r.processed_reads || 0),
      missed_reads: Number(r.missed_reads || 0),
      duplicate_reads: Number(r.duplicate_reads || 0),
      avg_rssi: r.avg_rssi !== null ? Number(r.avg_rssi) : null,
      isSimulated: !r.is_live_hardware || r.status === 'simulated' || r.pipeline === 'simulation' || r.integration_mode === 'simulation',
    }));

    const evW = buildEventWhere(filters, range.startIso, range.endIso, 'e');
    const recentEvents = await adb.all(`
      SELECT e.id, e.event_uid, e.tag_epc, e.reader_code, e.event_type, e.status, e.rssi,
             e.event_timestamp, e.pipeline, e.data_source_label, e.is_simulated, e.is_baseline,
             p.name AS product_name, p.sku AS product_sku, p.department,
             z.code AS zone_code, z.name AS zone_name
      FROM rfid_events e
      LEFT JOIN products p ON p.id = e.product_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE ${evW.where}
      ORDER BY e.event_timestamp DESC, e.id DESC
      LIMIT 50
    `, evW.params);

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
    const zonePerformance = (await adb.all(`
      SELECT z.id, z.code, z.name, z.zone_type, st.name AS store_name,
             COUNT(*) AS sessions,
             SUM(s.detection_count) AS detections,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = z.store_id
      WHERE ${curSessW.where}
      GROUP BY z.id, z.code, z.name, z.zone_type, st.name
      ORDER BY sessions DESC
    `, curSessW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    // Peak Fashion Interaction Hours + Daypart summary in boutique configured timezone
    const temporal = await computeLocalTemporalStats(curSessW.where, curSessW.params);
    const { peakHours, dayparts, weekdayVsWeekend } = temporal;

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
      timezone,
    });

    const simCount = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curSessW.where} AND s.is_simulated = 1`, curSessW.params))?.cnt || 0);
    const liveCount = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curSessW.where} AND s.is_simulated = 0`, curSessW.params))?.cnt || 0);
    const deptScopeLabel = DEPARTMENT_LABELS[filters.department] || 'All Fashion Departments';

    const dbHealthRowRaw = filters.storeId
      ? await adb.get(`
          SELECT
            COUNT(*) AS total_sessions_db,
            SUM(CASE WHEN is_simulated = 0 THEN 1 ELSE 0 END) AS live_sessions_db,
            SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_sessions_db,
            MAX(first_detected_at) AS latest_session_at
          FROM interaction_sessions
          WHERE store_id = ?
        `, [filters.storeId])
      : await adb.get(`
          SELECT
            COUNT(*) AS total_sessions_db,
            SUM(CASE WHEN is_simulated = 0 THEN 1 ELSE 0 END) AS live_sessions_db,
            SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_sessions_db,
            MAX(first_detected_at) AS latest_session_at
          FROM interaction_sessions
        `);
    const dbHealthRow = {
      total_sessions_db: Number(dbHealthRowRaw?.total_sessions_db || 0),
      live_sessions_db: Number(dbHealthRowRaw?.live_sessions_db || 0),
      simulated_sessions_db: Number(dbHealthRowRaw?.simulated_sessions_db || 0),
      latest_session_at: dbHealthRowRaw?.latest_session_at || null,
    };
    const latestEventRow = await adb.get(`
      SELECT MAX(event_timestamp) AS latest_event_at
      FROM rfid_events
      WHERE status = 'processed'
    `);

    const storeScopedWindowCount = Number((filters.storeId
      ? await adb.get(`
          SELECT COUNT(*) AS cnt FROM interaction_sessions s
          WHERE s.first_detected_at >= ? AND s.first_detected_at <= ? AND s.store_id = ?
        `, [range.startIso, range.endIso, filters.storeId])
      : await adb.get(`
          SELECT COUNT(*) AS cnt FROM interaction_sessions s
          WHERE s.first_detected_at >= ? AND s.first_detected_at <= ?
        `, [range.startIso, range.endIso]))?.cnt || 0);

    let reasonCode = 'ok';
    let reasonMessage = '';
    if (range.invalidRange) {
      reasonCode = 'invalid_date_range';
      reasonMessage = 'Start date is later than end date. Adjust the custom date range to load analytics.';
    } else if (current.totalSessions === 0) {
      if ((dbHealthRow.total_sessions_db || 0) === 0) {
        reasonCode = 'no_data';
        reasonMessage = 'No qualified RFID interaction sessions have been recorded in the database yet.';
      } else if (filters.dataSource === 'live' && (dbHealthRow.live_sessions_db || 0) === 0) {
        reasonCode = 'live_only_no_hardware';
        reasonMessage = `Live Hardware Only filter is active, but zero live hardware reads have been ingested (${(dbHealthRow.simulated_sessions_db || 0).toLocaleString()} simulated sessions exist).`;
      } else if (storeScopedWindowCount > 0) {
        reasonCode = 'filter_no_match';
        reasonMessage = `${storeScopedWindowCount.toLocaleString()} sessions occurred in this date window, but none matched your active attribute, zone, or collection filters.`;
      } else {
        reasonCode = 'no_activity_in_window';
        reasonMessage = dbHealthRow.latest_session_at
          ? `No qualifying RFID detections were recorded between ${range.startIso.slice(0, 10)} and ${range.endIso.slice(0, 10)}. Latest recorded session was on ${dbHealthRow.latest_session_at.slice(0, 10)}.`
          : 'No qualifying RFID detections were recorded in the selected date range.';
      }
    }

    // 7. Data Quality & Garment Lifecycle Integrity Alerts
    const dataQualityAlerts = [];

    if (!hasVerifiedPos) {
      dataQualityAlerts.push({
        id: 'pos-unavailable',
        severity: 'warning',
        title: 'Verified POS purchase data is unavailable',
        explanation: simPosCount > 0
          ? `Only simulated POS test records (${simPosCount}) and RFID sales-zone events (${current.soldCount}) exist. RFID detections alone cannot prove purchase.`
          : 'No verified POS transactions (is_simulated = 0) are integrated for this period.',
        recommendedAction: 'Integrate live Point-of-Sale checkout & return webhooks to unlock Verified Units Sold, Revenue, Try-on Conversion, and Sell-through Rate.',
        count: simPosCount,
      });
    }

    if (current.soldCount > current.totalTaggedGarments && current.totalTaggedGarments > 0) {
      dataQualityAlerts.push({
        id: 'sales-exceed-tagged',
        severity: 'warning',
        title: `Recorded sales events (${current.soldCount.toLocaleString()}) exceed tagged garments (${current.totalTaggedGarments.toLocaleString()})`,
        explanation: 'Cumulative sales events can exceed current tagged inventory over time when multiple events occur per SKU or if a garment is recorded sold without a return lifecycle.',
        recommendedAction: 'Audit garment-level EPC lifecycles and reconcile cumulative POS transactions against opening sellable stock.',
        count: current.soldCount - current.totalTaggedGarments,
      });
    }

    const doubleSoldRow = await adb.get(`
      SELECT COUNT(*) AS cnt FROM (
        SELECT s.rfid_tag_id
        FROM interaction_sessions s
        WHERE ${curSessW.where} AND s.outcome = 'SOLD' AND s.rfid_tag_id IS NOT NULL
        GROUP BY s.rfid_tag_id
        HAVING COUNT(*) > 1
          AND NOT EXISTS (
            SELECT 1 FROM interaction_sessions sr
            WHERE sr.rfid_tag_id = s.rfid_tag_id AND sr.outcome = 'RETURNED' AND sr.is_qualified = 1
          )
      ) sub
    `, curSessW.params);
    const doubleSoldCnt = Number(doubleSoldRow?.cnt || 0);
    if (doubleSoldCnt > 0) {
      dataQualityAlerts.push({
        id: 'double-sold-garment',
        severity: 'critical',
        title: `${doubleSoldCnt} physical garment${doubleSoldCnt > 1 ? 's' : ''} recorded as sold multiple times without return`,
        explanation: 'A single physical EPC cannot be sold twice without a valid return and resale lifecycle.',
        recommendedAction: 'Review flagged EPC timelines in Administration → Data Quality and deduplicate repeat checkout-zone reads.',
        count: doubleSoldCnt,
      });
    }

    const unmappedEventsCnt = Number((await adb.get(`
      SELECT COUNT(*) AS cnt FROM rfid_events e
      WHERE ${evW.where} AND (e.product_id IS NULL OR e.rfid_tag_id IS NULL)
    `, evW.params))?.cnt || 0);
    if (unmappedEventsCnt > 0) {
      dataQualityAlerts.push({
        id: 'unmapped-rfid-events',
        severity: 'warning',
        title: `${unmappedEventsCnt.toLocaleString()} RFID event${unmappedEventsCnt > 1 ? 's' : ''} lack a valid garment identifier`,
        explanation: 'Unmapped EPC reads cannot be attributed to a catalog SKU or garment lifecycle.',
        recommendedAction: 'Map unknown EPCs in Product Management → RFID EPC Mapping or archive non-store tags.',
        count: unmappedEventsCnt,
      });
    }

    const dupEpcCnt = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM (SELECT epc FROM rfid_tags GROUP BY epc HAVING COUNT(*) > 1) sub`))?.cnt || 0);
    if (dupEpcCnt > 0) {
      dataQualityAlerts.push({
        id: 'duplicate-epc',
        severity: 'critical',
        title: `${dupEpcCnt} duplicate EPC identifier${dupEpcCnt > 1 ? 's' : ''} detected in tag registry`,
        explanation: 'Duplicate EPCs cause conflicting zone attribution and inaccurate garment counts.',
        recommendedAction: 'Deactivate duplicate tag assignments in RFID EPC Mapping.',
        count: dupEpcCnt,
      });
    }

    const dupPosCnt = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM (SELECT transaction_ref FROM pos_transactions GROUP BY transaction_ref HAVING COUNT(*) > 1) sub`))?.cnt || 0);
    if (dupPosCnt > 0) {
      dataQualityAlerts.push({
        id: 'duplicate-pos-tx',
        severity: 'critical',
        title: `${dupPosCnt} duplicate POS transaction reference${dupPosCnt > 1 ? 's' : ''} detected`,
        explanation: 'Duplicate transaction IDs inflate Units Sold and Revenue.',
        recommendedAction: 'Deduplicate POS transaction ingestion by unique transaction_ref.',
        count: dupPosCnt,
      });
    }

    const orphanReturnsCnt = Number((await adb.get(`
      SELECT COUNT(*) AS cnt
      FROM interaction_sessions s
      WHERE ${curSessW.where} AND s.outcome = 'RETURNED' AND s.rfid_tag_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM interaction_sessions ss
          WHERE ss.rfid_tag_id = s.rfid_tag_id AND ss.outcome = 'SOLD' AND ss.first_detected_at <= s.first_detected_at
        )
        AND NOT EXISTS (
          SELECT 1 FROM pos_transactions pt
          WHERE pt.rfid_tag_id = s.rfid_tag_id AND pt.quantity > 0 AND pt.purchased_at <= s.first_detected_at
        )
    `, curSessW.params))?.cnt || 0);
    if (orphanReturnsCnt > 0) {
      dataQualityAlerts.push({
        id: 'orphan-returns',
        severity: 'info',
        title: `${orphanReturnsCnt.toLocaleString()} return-to-rack event${orphanReturnsCnt > 1 ? 's' : ''} without a matching prior sale`,
        explanation: 'These reflect garments returned from fitting rooms or customer handling back to display racks, not financial POS returns.',
        recommendedAction: 'Keep display-rack return events separate from verified POS financial returns.',
        count: orphanReturnsCnt,
      });
    }

    const invMismatchCnt = Number((await adb.get(`
      SELECT COUNT(DISTINCT p.id) AS cnt
      FROM products p
      JOIN rfid_tags t ON t.product_id = p.id
      WHERE p.deleted_at IS NULL AND p.stock_status = 'out_of_stock'
        AND EXISTS (
          SELECT 1 FROM interaction_sessions s
          WHERE s.product_id = p.id AND s.first_detected_at >= ? AND s.first_detected_at <= ?
        )
    `, [range.startIso, range.endIso]))?.cnt || 0);
    if (invMismatchCnt > 0) {
      dataQualityAlerts.push({
        id: 'inventory-mismatch',
        severity: 'warning',
        title: `${invMismatchCnt} out-of-stock SKU${invMismatchCnt > 1 ? 's' : ''} still showing active RFID detections`,
        explanation: 'Catalog stock status is marked out_of_stock while tagged garments are still being detected on the floor.',
        recommendedAction: 'Reconcile physical cycle count with catalog stock_status in Product Management.',
        count: invMismatchCnt,
      });
    }

    const historicalDailySummary = await adb.all(`
      SELECT summary_date, reader_event_count, mirror_session_count, pos_transaction_count, data_status
      FROM historical_daily_summaries
      ORDER BY summary_date ASC
    `);

    return {
      range,
      timezone,
      rules,
      verifiedPosMetrics,
      simulatedPosMetrics,
      historicalDailySummary,
      dataQualityAlerts,
      dataClassifications: {
        rfidDetectedEvents: current.totalDetections,
        simulatedSalesEvents: simCount > 0 ? current.soldCount : 0,
        verifiedPosSales: verifiedPosRow?.sales_transactions || 0,
        verifiedReturns: verifiedReturnedUnits,
        unmatchedTransactions: verifiedPosRow?.unmatched_transactions || 0,
        simulatedSessions: simCount,
        rfidObservedSessions: liveCount,
        posVerifiedTransactions: verifiedPosRow?.sales_transactions || 0,
      },
      dataFreshness: {
        latestRfidEventAt: latestEventRow.latest_event_at || null,
        latestSessionAt: dbHealthRow.latest_session_at || null,
        latestVerifiedPosAt: verifiedPosRow?.latest_verified_at || null,
        posLastSyncAt: posLastSyncAt || null,
        validationStatus: dataQualityAlerts.some((a) => a.severity === 'critical')
          ? 'attention_required'
          : hasVerifiedPos
            ? 'verified'
            : 'pos_pending',
      },
      departmentComparison: {
        men: { ...menMetrics, previousSessions: prevMen.totalSessions, growthPct: calcGrowthPct(menMetrics.totalSessions, prevMen.totalSessions) },
        women: { ...womenMetrics, previousSessions: prevWomen.totalSessions, growthPct: calcGrowthPct(womenMetrics.totalSessions, prevWomen.totalSessions) },
        kids: { ...kidsMetrics, previousSessions: prevKids.totalSessions, growthPct: calcGrowthPct(kidsMetrics.totalSessions, prevKids.totalSessions) },
        boys: { ...boysMetrics, previousSessions: prevBoys.totalSessions, growthPct: calcGrowthPct(boysMetrics.totalSessions, prevBoys.totalSessions) },
        girls: { ...girlsMetrics, previousSessions: prevGirls.totalSessions, growthPct: calcGrowthPct(girlsMetrics.totalSessions, prevGirls.totalSessions) },
        baby: { ...babyMetrics, previousSessions: prevBaby.totalSessions, growthPct: calcGrowthPct(babyMetrics.totalSessions, prevBaby.totalSessions) },
        dailySeries: deptDailyRaw,
        categoryComparison,
        zoneComparison: deptZoneComparison,
      },
      dataNotice: {
        containsSimulatedData: simCount > 0,
        simulatedSessionsCount: simCount,
        liveSessionsCount: liveCount,
        totalSessionsCount: current.totalSessions,
        methodologyNote: `All metrics reflect active ${deptScopeLabel} RFID telemetry. Qualified sessions group consecutive reads using configurable inactivity rules and do not identify individual shoppers.`,
        dataAvailability: {
          reasonCode,
          reasonMessage,
          invalidRange: Boolean(range.invalidRange),
          latestSessionAt: dbHealthRow.latest_session_at || null,
          latestEventAt: latestEventRow.latest_event_at || null,
          totalSessionsInDb: dbHealthRow.total_sessions_db || 0,
          liveSessionsInDb: dbHealthRow.live_sessions_db || 0,
          simulatedSessionsInDb: dbHealthRow.simulated_sessions_db || 0,
          totalReaders,
          onlineReaders: readerStatusMap.online,
          warningReaders: readerStatusMap.warning,
          offlineReaders: readerStatusMap.offline,
        },
      },
      kpis: [
        {
          id: 'total_detections',
          title: 'Total RFID Detections',
          value: current.totalDetections,
          previousValue: previous.totalDetections,
          changePct: calcGrowthPct(current.totalDetections, previous.totalDetections),
          unit: 'reads',
          definition: 'Total valid RFID tag detection events mapped to active fashion garments.',
        },
        {
          id: 'total_tagged_garments',
          title: 'Total Tagged Garments',
          value: current.totalTaggedGarments,
          subValue: `${current.totalCatalogProducts} active SKUs in catalog`,
          previousValue: null,
          changePct: null,
          unit: 'garments',
          definition: 'Active fashion garments with assigned RFID EPC tags in selected store/collection scope.',
        },
        {
          id: 'total_sessions',
          title: 'Qualified Product Interactions',
          value: current.qualifiedSessions,
          previousValue: previous.qualifiedSessions,
          changePct: calcGrowthPct(current.qualifiedSessions, previous.qualifiedSessions),
          unit: 'sessions',
          definition: `Sessions satisfying configured qualification rules (${rules.inactivityTimeoutSec}s inactivity timeout).`,
        },
        {
          id: 'unique_dresses',
          title: 'Unique Products Detected',
          value: current.uniqueEpcsDetected,
          subValue: `${current.uniqueProducts} of ${current.totalCatalogProducts} catalog SKUs`,
          previousValue: previous.uniqueEpcsDetected,
          changePct: calcGrowthPct(current.uniqueEpcsDetected, previous.uniqueEpcsDetected),
          unit: 'EPCs',
          definition: 'Distinct RFID EPCs detected in valid events during the selected period.',
        },
        {
          id: 'avg_duration',
          title: 'Average Interaction Duration',
          value: current.avgDurationSec,
          previousValue: previous.avgDurationSec,
          changePct: current.avgDurationSec !== null && previous.avgDurationSec !== null ? calcGrowthPct(current.avgDurationSec, previous.avgDurationSec) : null,
          unit: 'sec',
          subValue: current.totalSessions > 0 ? `Median: ${current.medianDurationSec}s • ${current.longCount} deep (>60s)` : 'No qualifying sessions',
          definition: 'Total valid session duration divided by valid interaction sessions (N/A when zero sessions).',
        },
        {
          id: 'repeat_rate',
          title: 'Repeat Garment Engagement',
          value: current.repeatInteractionRate,
          previousValue: previous.totalSessions > 0 ? previous.repeatInteractionRate : null,
          changePct: current.repeatInteractionRate !== null && previous.repeatInteractionRate !== null ? calcGrowthPct(current.repeatInteractionRate, previous.repeatInteractionRate) : null,
          unit: '%',
          subValue: current.repeatDenominator > 0 ? `${current.repeatNumerator} of ${current.repeatDenominator} garments` : 'No interacted garments',
          definition: current.repeatDenominator > 0
            ? `Garments with >1 qualifying session (${current.repeatNumerator}/${current.repeatDenominator}) divided by garments with >=1 qualifying session.`
            : 'Garments with multiple qualifying sessions divided by garments with >=1 qualifying session.',
        },
      ],
      outcomeKpis: [
        {
          id: 'sold_items',
          title: hasVerifiedPos ? 'Verified Units Sold' : hasSimulatedPos ? 'Simulated POS Units Sold' : 'Recorded Sales Events',
          outcome: 'SOLD',
          value: hasVerifiedPos ? verifiedUnitsSold : hasSimulatedPos ? simUnitsSold : current.soldCount,
          previousValue: hasVerifiedPos
            ? prevVerifiedUnitsSold
            : hasSimulatedPos
              ? (prevSimPosRow?.units_sold || 0)
              : previous.soldCount,
          changePct: hasVerifiedPos
            ? calcGrowthPct(verifiedUnitsSold, prevVerifiedUnitsSold)
            : hasSimulatedPos
              ? calcGrowthPct(simUnitsSold, prevSimPosRow?.units_sold || 0)
              : calcGrowthPct(current.soldCount, previous.soldCount),
          unit: (hasVerifiedPos || hasSimulatedPos) ? 'units' : 'events',
          subValue: hasSimulatedPos ? `₹${Math.round(simPosRow?.total_revenue || 0).toLocaleString('en-IN')} (${simPosRow?.sales_transactions || 0} SIMULATED_POS tx)` : undefined,
          dataSource: hasVerifiedPos ? 'POS Verified Data' : hasSimulatedPos ? 'SIMULATED_POS (Synthetic)' : (simCount > 0 ? 'Simulated RFID / POS' : 'RFID Observed Data'),
          provenance: hasVerifiedPos ? 'verified' : (simCount > 0 || hasSimulatedPos ? 'simulated' : 'observed'),
          definition: hasVerifiedPos
            ? 'Sum of quantities from verified completed POS sales transactions (is_simulated = 0).'
            : hasSimulatedPos
              ? 'Units sold calculated strictly from SIMULATED_POS synthetic sales records (not inferred from RFID detections).'
              : 'Recorded sales-related events from simulated telemetry. Does not represent verified unique POS purchases.',
        },
        {
          id: 'tried_items',
          title: 'Try-on Sessions',
          outcome: 'TRIED',
          value: current.triedCount,
          previousValue: previous.triedCount,
          changePct: calcGrowthPct(current.triedCount, previous.triedCount),
          unit: 'sessions',
          dataSource: liveCount > 0 && simCount === 0 ? 'RFID Observed Data' : 'Simulated RFID Data',
          provenance: liveCount > 0 && simCount === 0 ? 'observed' : 'simulated',
          definition: 'Garment-level sessions with fitting-room or Smart Mirror zone detection evidence. Never counted as purchases or unique shoppers.',
        },
        {
          id: 'returned_items',
          title: hasVerifiedPos ? 'Verified Returned Units' : (hasSimulatedPos && simReturnedUnits > 0) ? 'Simulated POS Returns' : 'Return Events',
          outcome: 'RETURNED',
          value: hasVerifiedPos ? verifiedReturnedUnits : (hasSimulatedPos && simReturnedUnits > 0) ? simReturnedUnits : current.returnedCount,
          previousValue: hasVerifiedPos ? prevVerifiedReturnedUnits : (hasSimulatedPos && simReturnedUnits > 0) ? (prevSimPosRow?.returned_units || 0) : previous.returnedCount,
          changePct: hasVerifiedPos
            ? calcGrowthPct(verifiedReturnedUnits, prevVerifiedReturnedUnits)
            : (hasSimulatedPos && simReturnedUnits > 0)
              ? calcGrowthPct(simReturnedUnits, prevSimPosRow?.returned_units || 0)
              : calcGrowthPct(current.returnedCount, previous.returnedCount),
          unit: (hasVerifiedPos || (hasSimulatedPos && simReturnedUnits > 0)) ? 'units' : 'events',
          dataSource: hasVerifiedPos ? 'POS Verified Data' : (hasSimulatedPos && simReturnedUnits > 0) ? 'SIMULATED_POS (Synthetic)' : (simCount > 0 ? 'Simulated RFID Data' : 'RFID Observed Data'),
          provenance: hasVerifiedPos ? 'verified' : (simCount > 0 || hasSimulatedPos ? 'simulated' : 'observed'),
          definition: hasVerifiedPos
            ? 'Number of units actually returned in verified POS records.'
            : (hasSimulatedPos && simReturnedUnits > 0)
              ? 'Returned garment units from SIMULATED_POS synthetic records.'
              : `Garments returning to display racks under configured return rule (${rules.returnRuleThresholdSec}s). Not financial POS returns.`,
        },
        {
          id: 'unclassified_items',
          title: 'Unclassified Items',
          outcome: 'UNCLASSIFIED',
          value: current.unclassifiedCount,
          previousValue: previous.unclassifiedCount,
          changePct: calcGrowthPct(current.unclassifiedCount, previous.unclassifiedCount),
          unit: 'sessions',
          dataSource: liveCount > 0 && simCount === 0 ? 'RFID Observed Data' : 'Simulated RFID Data',
          provenance: liveCount > 0 && simCount === 0 ? 'observed' : 'simulated',
          definition: 'Sessions without sufficient POS, fitting-room, or return evidence.',
        },
      ],
      executiveRateKpis: [
        {
          id: 'try_on_conversion_rate',
          title: 'Try-on Conversion Rate',
          value: tryOnConversionRate,
          previousValue: prevTryOnConversionRate,
          changePct: tryOnConversionRate !== null && prevTryOnConversionRate !== null
            ? Number((tryOnConversionRate - prevTryOnConversionRate).toFixed(1))
            : null,
          unit: '%',
          available: tryOnConversionRate !== null,
          dataSource: hasVerifiedPos ? 'POS + RFID Linked' : hasSimulatedPos ? 'SIMULATED_POS + RFID (Synthetic)' : 'POS Integration Required',
          provenance: tryOnConversionRate !== null ? (hasVerifiedPos ? 'verified' : 'simulated') : 'unavailable',
          subValue: tryOnConversionRate !== null
            ? `${matchedFittingSessions} ${hasVerifiedPos ? 'POS-matched' : 'SIMULATED_POS-matched'} / ${qualifiedFittingSessions} fitting sessions`
            : 'POS integration required to calculate this metric.',
          definition: 'POS-matched fitting-room sessions ÷ qualified fitting-room sessions × 100.',
        },
        {
          id: 'sell_through_rate',
          title: 'Sell-through Rate',
          value: sellThroughRate,
          previousValue: prevSellThroughRate,
          changePct: sellThroughRate !== null && prevSellThroughRate !== null
            ? Number((sellThroughRate - prevSellThroughRate).toFixed(1))
            : null,
          unit: '%',
          available: sellThroughRate !== null,
          dataSource: hasVerifiedPos ? 'POS + Inventory Verified' : hasSimulatedPos ? 'SIMULATED_POS + Inventory (Synthetic)' : 'POS Integration Required',
          provenance: sellThroughRate !== null ? (hasVerifiedPos ? 'verified' : 'simulated') : 'unavailable',
          subValue: sellThroughRate !== null
            ? `${hasVerifiedPos ? verifiedNetUnitsSold : Math.max(0, simNetUnitsSold)} ${hasVerifiedPos ? 'verified' : 'simulated'} net sold / ${current.totalTaggedGarments} opening inventory`
            : 'POS integration required to calculate this metric.',
          definition: 'Net units sold during the selected period ÷ eligible opening inventory × 100.',
        },
      ],
      recentEvents,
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

  function generateInsights({ current, previous, zonePerformance, topProducts, peakHours, readerStatusMap, range, menMetrics, womenMetrics, timezone }) {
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
        summary: `${topD.name} (${DEPARTMENT_LABELS[topD.department] || topD.department || 'Apparel'} • ${topD.category_name || topD.subcategory || 'Fashion'}, ${topD.size || '-'}) recorded ${topD.sessions} sessions at ${topD.avg_duration_sec}s average engagement.`,
        metric: `${topD.sessions} sessions`,
      });
    }

    const sortedHours = [...peakHours].sort((a, b) => b.sessions - a.sessions);
    if (sortedHours[0]?.sessions > 0) {
      const topHour = sortedHours[0];
      const nextHour = (topHour.hour + 1) % 24;
      const tzLabel = timezone?.shortLabel || 'Boutique Local Time';
      insights.push({
        type: 'peak_hour',
        severity: 'info',
        title: `Peak Activity Hour: ${topHour.label}–${String(nextHour).padStart(2, '0')}:00`,
        summary: `Garment interaction volume peaked at ${topHour.label} (${tzLabel}) with ${topHour.sessions} qualified sessions over the ${range.spanDays}-day window.`,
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

  async function getInteractionAnalytics(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const timezone = await resolveBoutiqueTimezoneContext(filters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const rules = await getSessionizationRulesAsync(db);
    const current = await computePeriodMetrics(filters, range.startIso, range.endIso);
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
    if (rawFilters.outcome) {
      extraClauses.push('s.outcome = ?');
      extraParams.push(String(rawFilters.outcome).toUpperCase());
    }
    if (rawFilters.search) {
      const q = `%${String(rawFilters.search).trim()}%`;
      extraClauses.push(`(s.session_code ${likeOp} ? OR p.name ${likeOp} ? OR p.sku ${likeOp} ? OR t.epc ${likeOp} ? OR z.name ${likeOp} ?)`);
      extraParams.push(q, q, q, q, q);
    }

    const fullWhere = extraClauses.join(' AND ');
    const total = Number((await adb.get(`
      SELECT COUNT(*) AS cnt
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      WHERE ${fullWhere}
    `, extraParams))?.cnt || 0);

    const sessions = await adb.all(`
      SELECT s.*, p.name AS product_name, p.sku AS product_sku, p.image_url AS product_image_url,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color,
             t.epc AS tag_epc, st.name AS store_name, st.code AS store_code,
             z.name AS zone_name, z.code AS zone_code,
             pz.name AS previous_zone_name, pz.code AS previous_zone_code,
             r.reader_code, r.name AS reader_name,
             pt.transaction_ref AS pos_ref, pt.purchased_at AS pos_purchased_at
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN stores st ON st.id = s.store_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      LEFT JOIN store_zones pz ON pz.id = s.previous_zone_id
      LEFT JOIN rfid_readers r ON r.id = s.rfid_reader_id
      LEFT JOIN pos_transactions pt ON pt.id = s.pos_transaction_id
      WHERE ${fullWhere}
      ORDER BY ${sortCol} ${sortDir}
      LIMIT ? OFFSET ?
    `, [...extraParams, pageSize, offset]);

    const repeatProducts = (await adb.all(`
      SELECT p.id, p.sku, p.name, p.department, c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color, p.image_url,
             COUNT(*) AS session_count,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec,
             SUM(s.detection_count) AS total_detections
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE ${sessW.where}
      GROUP BY p.id, p.sku, p.name, p.department, c.name, p.subcategory, p.dress_type,
               p.size, p.dress_size, p.color, p.dress_color, p.image_url
      HAVING COUNT(*) > 1
      ORDER BY session_count DESC
      LIMIT 20
    `, sessW.params)).map((r) => ({
      ...r,
      session_count: Number(r.session_count || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
      total_detections: Number(r.total_detections || 0),
    }));

    const dailyTrends = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS date,
             COUNT(*) AS sessions,
             COUNT(DISTINCT s.rfid_tag_id) AS active_tags,
             ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s
      WHERE ${sessW.where}
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY date ASC
    `, sessW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      active_tags: Number(r.active_tags || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    const posWhere = ['pt.purchased_at >= ?', 'pt.purchased_at <= ?', 'pt.quantity > 0'];
    const posParams = [range.startIso, range.endIso];
    appendProductAttributeFilters(posWhere, posParams, filters, 'pt');
    if (filters.storeId) {
      posWhere.push('pt.store_id = ?');
      posParams.push(filters.storeId);
    }
    if (filters.dataSource === 'live' || filters.dataSource === 'physical') {
      posWhere.push('pt.is_simulated = 0');
    } else if (filters.dataSource === 'simulated') {
      posWhere.push('pt.is_simulated = 1');
    } else if (filters.dataSource === 'imported') {
      posWhere.push("pt.data_source = 'imported'");
    }
    const posPurchases = Number((await adb.get(`SELECT COUNT(DISTINCT pt.transaction_ref) AS cnt FROM pos_transactions pt WHERE ${posWhere.join(' AND ')}`, posParams))?.cnt || 0);
    const deepEngagements = current.mediumCount + current.longCount;

    const funnel = [
      {
        stage: 'Valid Garment RFID Reads',
        count: current.totalDetections,
        basis: 'Observed',
        description: 'Valid RFID detection events mapped to active fashion garments.',
      },
      {
        stage: 'Qualified Product Sessions',
        count: current.qualifiedSessions,
        basis: 'Sessionized',
        description: `Reads grouped with ${rules.inactivityTimeoutSec}s timeout & ${rules.duplicateWindowSec}s duplicate suppression.`,
      },
      {
        stage: 'Fitting-Room & Deep Engagement',
        count: current.triedCount + current.returnedCount + current.soldCount || deepEngagements,
        basis: 'Inferred',
        description: `Garments tried in fitting suites (${current.triedCount} TRIED, ${current.returnedCount} RETURNED) or deep engagement (> ${rules.mediumMaxSec}s).`,
      },
      {
        stage: 'POS-Confirmed Sales',
        count: posPurchases > 0 ? posPurchases : null,
        basis: posPurchases > 0 ? 'POS Confirmed' : 'Not Connected',
        description: posPurchases > 0
          ? `${posPurchases} POS-confirmed sale records matching RFID tags (never inferred from signal loss alone).`
          : 'No POS sale records in selected source/window. RFID signal loss alone does not classify a sale.',
      },
    ];

    return {
      range,
      timezone,
      rules,
      metrics: {
        ...current,
        interactionsPerHour: Number((current.totalSessions / (range.spanDays * 24)).toFixed(2)),
      },
      outcomeBreakdown: [
        { outcome: 'SOLD', count: current.soldCount },
        { outcome: 'TRIED', count: current.triedCount },
        { outcome: 'RETURNED', count: current.returnedCount },
        { outcome: 'UNCLASSIFIED', count: current.unclassifiedCount },
      ],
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

  async function getSessionDetail(sessionId, authUser) {
    if (!Number.isInteger(sessionId) || sessionId <= 0) return null;
    const scope = applyUserStoreScope({}, authUser);

    const session = await adb.get(`
      SELECT s.*, p.name AS product_name, p.sku AS product_sku, p.image_url AS product_image_url,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             c.name AS category_name,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.garment_type, p.style, p.barcode,
             t.epc AS tag_epc, st.name AS store_name, st.code AS store_code, st.timezone AS store_timezone,
             z.name AS zone_name, z.code AS zone_code, z.zone_type AS zone_type,
             pz.name AS previous_zone_name, pz.code AS previous_zone_code,
             r.reader_code, r.name AS reader_name,
             pt.transaction_ref AS pos_ref, pt.purchased_at AS pos_purchased_at, pt.amount AS pos_amount, pt.quantity AS pos_quantity
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN stores st ON st.id = s.store_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      LEFT JOIN store_zones pz ON pz.id = s.previous_zone_id
      LEFT JOIN rfid_readers r ON r.id = s.rfid_reader_id
      LEFT JOIN pos_transactions pt ON pt.id = s.pos_transaction_id
      WHERE s.id = ?
        ${scope.storeId ? 'AND s.store_id = ?' : ''}
    `, scope.storeId ? [sessionId, scope.storeId] : [sessionId]);

    if (!session) return null;

    const firstMs = Date.parse(session.first_detected_at);
    const lastMs = Date.parse(session.last_detected_at);
    const tlStart = Number.isFinite(firstMs) ? new Date(firstMs - 5000).toISOString() : session.first_detected_at;
    const tlEnd = Number.isFinite(lastMs) ? new Date(lastMs + 5000).toISOString() : session.last_detected_at;
    const slStart = Number.isFinite(firstMs) ? new Date(firstMs - 60000).toISOString() : session.first_detected_at;
    const slEnd = Number.isFinite(lastMs) ? new Date(lastMs + 300000).toISOString() : session.last_detected_at;

    const timeline = await adb.all(`
      SELECT e.id, e.event_uid, e.tag_epc, e.reader_code, e.rssi, e.antenna_port,
             e.event_timestamp, e.status, e.source_type, e.pipeline, e.is_simulated,
             z.code AS zone_code, z.name AS zone_name
      FROM rfid_events e
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE e.rfid_tag_id = ?
        AND e.store_id = ?
        AND e.event_timestamp >= ?
        AND e.event_timestamp <= ?
        AND e.pipeline = ?
      ORDER BY e.event_timestamp ASC, e.id ASC
      LIMIT 60
    `, [
      session.rfid_tag_id,
      session.store_id,
      tlStart,
      tlEnd,
      session.pipeline || 'synthetic'
    ]);

    const signalLossEvents = await adb.all(`
      SELECT id, last_successful_detection_at, inferred_signal_loss_start_at, signal_loss_confirmed_at,
             missing_duration_sec, threshold_sec, status
      FROM signal_loss_events
      WHERE rfid_tag_id = ? AND store_id = ?
        AND last_successful_detection_at >= ?
        AND last_successful_detection_at <= ?
      ORDER BY last_successful_detection_at ASC
      LIMIT 10
    `, [session.rfid_tag_id, session.store_id, slStart, slEnd]);

    return {
      session,
      timeline,
      signalLossEvents,
    };
  }

  async function getProductIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const timezone = await resolveBoutiqueTimezoneContext(filters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');
    const prevW = buildSessionWhere(filters, range.prevStartIso, range.prevEndIso, 's');

    const totalSessions = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM interaction_sessions s WHERE ${curW.where}`, curW.params))?.cnt || 0);

    const prodClauses = ['p.deleted_at IS NULL'];
    const prodParams = [];
    if (filters.storeId) {
      prodClauses.push('p.store_id = ?');
      prodParams.push(filters.storeId);
    }
    const attrSql = buildProductAttributeSql(filters, 'p');
    prodClauses.push(...attrSql.clauses);
    prodParams.push(...attrSql.params);

    const productRows = (await adb.all(`
      SELECT p.id, p.sku, p.name, p.unit_price, p.is_active, p.image_url,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             p.brand, p.material, p.available_sizes, p.stock_status,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             p.dress_type, p.dress_size, p.dress_color,
             c.id AS category_id, c.name AS category_name, st.name AS store_name, z.name AS default_zone_name,
             (SELECT t.epc FROM rfid_tags t WHERE t.product_id = p.id ORDER BY t.id ASC LIMIT 1) AS primary_epc,
             (SELECT COUNT(*) FROM rfid_tags t WHERE t.product_id = p.id) AS tag_count,
             COUNT(s.id) AS sessions,
             SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried_sessions,
             SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_count,
             SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned_count,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
             COALESCE(MAX(s.duration_sec), 0) AS max_duration_sec,
             SUM(CASE WHEN s.classification = 'long' THEN 1 ELSE 0 END) AS long_sessions
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores st ON st.id = p.store_id
      LEFT JOIN store_zones z ON z.id = p.default_zone_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY p.id, p.sku, p.name, p.unit_price, p.is_active, p.image_url, p.department, c.department,
               p.brand, p.material, p.available_sizes, p.stock_status, p.subcategory, p.dress_type,
               p.size, p.dress_size, p.color, p.dress_color, c.id, c.name, st.name, z.name
      ORDER BY sessions DESC, avg_duration_sec DESC, p.name ASC, p.id ASC, p.name ASC
    `, [...curW.params, ...prodParams])).map((r) => ({
      ...r,
      unit_price: Number(r.unit_price || 0),
      tag_count: Number(r.tag_count || 0),
      sessions: Number(r.sessions || 0),
      tried_sessions: Number(r.tried_sessions || 0),
      sold_count: Number(r.sold_count || 0),
      returned_count: Number(r.returned_count || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
      max_duration_sec: Number(r.max_duration_sec || 0),
      long_sessions: Number(r.long_sessions || 0),
    }));

    const prevMap = new Map(
      (await adb.all(`
        SELECT s.product_id, COUNT(*) AS sessions
        FROM interaction_sessions s
        WHERE ${prevW.where} AND s.product_id IS NOT NULL
        GROUP BY s.product_id
      `, prevW.params)).map((r) => [r.product_id, Number(r.sessions || 0)])
    );

    const posProdClauses = ['pt.purchased_at >= ?', 'pt.purchased_at <= ?', 'pt.product_id IS NOT NULL'];
    const posProdParams = [range.startIso, range.endIso];
    if (filters.storeId) {
      posProdClauses.push('pt.store_id = ?');
      posProdParams.push(filters.storeId);
    }
    if (filters.dataSource === 'live' || filters.dataSource === 'physical') {
      posProdClauses.push('pt.is_simulated = 0');
    } else if (filters.dataSource === 'simulated') {
      posProdClauses.push('pt.is_simulated = 1');
    } else if (filters.dataSource === 'imported') {
      posProdClauses.push("pt.data_source = 'imported'");
    }
    const posRows = await adb.all(`
      SELECT pt.product_id,
             COALESCE(SUM(pt.quantity), 0) AS pos_units_sold,
             ${round2('COALESCE(SUM(pt.amount), 0)')} AS pos_sales_inr,
             COUNT(*) AS pos_transactions
      FROM pos_transactions pt
      WHERE ${posProdClauses.join(' AND ')}
      GROUP BY pt.product_id
    `, posProdParams);
    const posMap = new Map(posRows.map((r) => [r.product_id, r]));
    const hasPosRecords = posRows.length > 0;
    const enriched = productRows.map((row, idx) => {
      const prevSessions = prevMap.get(row.id) || 0;
      const growthPct = calcGrowthPct(row.sessions, prevSessions);
      const sharePct = totalSessions > 0 ? Number(((row.sessions / totalSessions) * 100).toFixed(1)) : 0;
      const tried = row.tried_sessions || 0;
      const posStat = posMap.get(row.id);
      const sold = posStat ? Math.max(0, Number(posStat.pos_units_sold || 0)) : (row.sold_count || 0);
      const returned = row.returned_count || 0;
      const tryBase = tried + sold;
      const conversionRate = tryBase > 0 && (hasPosRecords || sold > 0)
        ? Number(((sold / tryBase) * 100).toFixed(1))
        : null;
      let performanceStatus = 'Steady';
      if (row.sessions === 0) performanceStatus = 'Inactive';
      else if (tried >= 3 && conversionRate !== null && conversionRate < 25) performanceStatus = 'High Try-Low Conv';
      else if (sold >= 2 || (row.sessions >= 15 && (conversionRate === null || conversionRate >= 30))) performanceStatus = 'Top Performer';
      else if (row.sessions <= 2) performanceStatus = 'Underperforming';

      return {
        ...row,
        rank: idx + 1,
        pickup_sessions: row.sessions,
        tried_sessions: tried,
        sold_count: sold,
        pos_units_sold: Number(posStat?.pos_units_sold || 0),
        pos_sales_inr: Number(posStat?.pos_sales_inr || 0),
        pos_transactions: Number(posStat?.pos_transactions || 0),
        returned_count: returned,
        conversion_rate: conversionRate,
        performance_status: performanceStatus,
        previousSessions: prevSessions,
        growthPct,
        engagementSharePct: sharePct,
      };
    });

    const departmentBreakdown = (await adb.all(`
      SELECT COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             CASE COALESCE(NULLIF(p.department, ''), c.department, 'women')
               WHEN 'men' THEN 'Men''s Wear'
               WHEN 'women' THEN 'Women''s Wear'
               WHEN 'boys' THEN 'Boys'' Wear'
               WHEN 'girls' THEN 'Girls'' Wear'
               WHEN 'baby' THEN 'Baby Wear'
               ELSE 'Apparel'
             END AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY COALESCE(NULLIF(p.department, ''), c.department, 'women')
      ORDER BY sessions DESC
    `, [...curW.params, ...prodParams])).map((r) => {
      const sessions = Number(r.sessions || 0);
      return {
        ...r,
        product_count: Number(r.product_count || 0),
        sessions,
        detections: Number(r.detections || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
        sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    const categoryBreakdown = (await adb.all(`
      SELECT c.id AS category_id, c.department, c.name AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')}
      GROUP BY c.id, c.department, c.name
      ORDER BY sessions DESC
    `, [...curW.params, ...prodParams])).map((r) => {
      const sessions = Number(r.sessions || 0);
      return {
        ...r,
        product_count: Number(r.product_count || 0),
        sessions,
        detections: Number(r.detections || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
        sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    const sizeBreakdown = (await adb.all(`
      SELECT COALESCE(p.size, p.dress_size) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(p.size, p.dress_size) IS NOT NULL AND TRIM(COALESCE(p.size, p.dress_size)) != ''
      GROUP BY COALESCE(p.size, p.dress_size)
      ORDER BY sessions DESC
    `, [...curW.params, ...prodParams])).map((r) => {
      const sessions = Number(r.sessions || 0);
      return {
        ...r,
        product_count: Number(r.product_count || 0),
        sessions,
        detections: Number(r.detections || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
        sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    const colorBreakdown = (await adb.all(`
      SELECT COALESCE(p.color, p.dress_color) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(p.color, p.dress_color) IS NOT NULL AND TRIM(COALESCE(p.color, p.dress_color)) != ''
      GROUP BY COALESCE(p.color, p.dress_color)
      ORDER BY sessions DESC
    `, [...curW.params, ...prodParams])).map((r) => {
      const sessions = Number(r.sessions || 0);
      return {
        ...r,
        product_count: Number(r.product_count || 0),
        sessions,
        detections: Number(r.detections || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
        sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    const typeBreakdown = (await adb.all(`
      SELECT COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS label,
             COUNT(DISTINCT p.id) AS product_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id AND (${curW.where})
      WHERE ${prodClauses.join(' AND ')} AND COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) IS NOT NULL
      GROUP BY COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name)
      ORDER BY sessions DESC
    `, [...curW.params, ...prodParams])).map((r) => {
      const sessions = Number(r.sessions || 0);
      return {
        ...r,
        product_count: Number(r.product_count || 0),
        sessions,
        detections: Number(r.detections || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
        sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0,
      };
    });

    let comparison = null;
    if (rawFilters.compareIds) {
      const ids = String(rawFilters.compareIds)
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((x) => Number.isFinite(x) && x > 0);
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(',');
        const items = enriched.filter((p) => ids.includes(p.id));
        const trendRows = (await adb.all(`
          SELECT s.product_id, substr(s.first_detected_at, 1, 10) AS date, COUNT(*) AS sessions
          FROM interaction_sessions s
          WHERE ${curW.where} AND s.product_id IN (${placeholders})
          GROUP BY s.product_id, substr(s.first_detected_at, 1, 10)
          ORDER BY date ASC
        `, [...curW.params, ...ids])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));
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

  async function getStoreZoneIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const timezone = await resolveBoutiqueTimezoneContext(filters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');
    const evW = buildEventWhere(filters, range.startIso, range.endIso, 'e');

    const aggRow = await adb.get(`
      SELECT COUNT(*) AS cnt,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM interaction_sessions s
      WHERE ${curW.where}
    `, curW.params);
    const totalSessions = Number(aggRow?.cnt || 0);
    const avgDurationSec = Number(aggRow?.avg_duration_sec || 0);
    const activeHours = Math.max(1, range.spanDays * 12);

    const zoneFilterClauses = ['z.deleted_at IS NULL'];
    const zoneFilterParams = [];
    if (filters.storeId) {
      zoneFilterClauses.push('z.store_id = ?');
      zoneFilterParams.push(filters.storeId);
    }
    if (filters.zoneId) {
      zoneFilterClauses.push('z.id = ?');
      zoneFilterParams.push(filters.zoneId);
    }

    const zones = (await adb.all(`
      SELECT z.*, st.name AS store_name, st.code AS store_code, st.timezone AS store_timezone,
             (
               SELECT COUNT(DISTINCT r.id)
               FROM rfid_readers r
               LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
               WHERE (r.store_zone_id = z.id OR rza.store_zone_id = z.id)
                 AND r.deleted_at IS NULL AND r.is_active = 1
             ) AS reader_count,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM store_zones z
      JOIN stores st ON st.id = z.store_id
      LEFT JOIN interaction_sessions s ON s.store_zone_id = z.id AND (${curW.where})
      WHERE ${zoneFilterClauses.join(' AND ')}
      GROUP BY z.id, st.name, st.code, st.timezone
      ORDER BY sessions DESC, z.code ASC, z.name ASC
    `, [...curW.params, ...zoneFilterParams])).map((z) => ({
      ...z,
      reader_count: Number(z.reader_count || 0),
      sessions: Number(z.sessions || 0),
      detections: Number(z.detections || 0),
      avg_duration_sec: Number(z.avg_duration_sec || 0),
    }));

    const maxSessions = Math.max(1, ...zones.map((z) => z.sessions));
    const zoneSessionRows = await adb.all(`
      SELECT s.store_zone_id, s.first_detected_at
      FROM interaction_sessions s
      WHERE ${curW.where}
    `, curW.params);

    const zoneHourMaps = new Map();
    const zoneTzById = new Map(zones.map((z) => [z.id, getSafeTimezone(z.store_timezone || timezone.primaryTimezone)]));
    for (const row of zoneSessionRows) {
      const tz = zoneTzById.get(row.store_zone_id) || timezone.primaryTimezone;
      const parts = getZonedParts(row.first_detected_at, tz);
      if (!zoneHourMaps.has(row.store_zone_id)) zoneHourMaps.set(row.store_zone_id, new Map());
      const hm = zoneHourMaps.get(row.store_zone_id);
      hm.set(parts.hour, (hm.get(parts.hour) || 0) + 1);
    }

    const enrichedZones = await Promise.all(zones.map(async (z) => {
      const sharePct = totalSessions > 0 ? Number(((z.sessions / totalSessions) * 100).toFixed(1)) : 0;
      const hm = zoneHourMaps.get(z.id);
      let bestHour = null;
      let bestCnt = -1;
      if (hm) {
        for (const [hr, cnt] of hm.entries()) {
          if (cnt > bestCnt) {
            bestCnt = cnt;
            bestHour = hr;
          }
        }
      }

      const readers = await adb.all(`
        SELECT DISTINCT r.id, r.reader_code, r.name, r.status, r.pipeline, r.is_live_hardware
        FROM rfid_readers r
        LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
        WHERE (r.store_zone_id = ? OR rza.store_zone_id = ?) AND r.deleted_at IS NULL AND r.is_active = 1
        ORDER BY r.reader_code ASC
      `, [z.id, z.id]);

      const zoneTz = getSafeTimezone(z.store_timezone || timezone.primaryTimezone);
      return {
        ...z,
        engagementSharePct: sharePct,
        sessionsPerActiveHour: Number((z.sessions / activeHours).toFixed(2)),
        intensityRatio: Number((z.sessions / maxSessions).toFixed(2)),
        peakHour: bestHour !== null ? `${String(bestHour).padStart(2, '0')}:00 (${zoneTz})` : 'N/A',
        readers,
      };
    }));

    function classifyDirection(fromType, toType, fromName, toName) {
      const fn = `${fromType || ''} ${fromName || ''}`.toLowerCase();
      const tn = `${toType || ''} ${toName || ''}`.toLowerCase();
      const fromIsFit = fn.includes('fitting');
      const toIsFit = tn.includes('fitting');
      const toIsBill = tn.includes('checkout') || tn.includes('billing') || tn.includes('sales');
      const fromIsBill = fn.includes('checkout') || fn.includes('billing') || fn.includes('sales');
      if (toIsBill && !fromIsBill) return 'To Billing';
      if (!fromIsFit && toIsFit) return 'Display -> Fitting';
      if (fromIsFit && !toIsFit) return 'Fitting -> Display';
      return 'Cross-Zone';
    }

    const rawTransitions = (await adb.all(`
      SELECT s.store_id,
             st.name AS store_name,
             st.code AS store_code,
             s.previous_zone_id AS from_zone_id,
             pz.code AS from_code,
             pz.name AS from_zone,
             pz.zone_type AS from_zone_type,
             s.store_zone_id AS to_zone_id,
             z.code AS to_code,
             z.name AS to_zone,
             z.zone_type AS to_zone_type,
             COUNT(*) AS transition_count
      FROM interaction_sessions s
      JOIN store_zones pz ON pz.id = s.previous_zone_id
      JOIN store_zones z ON z.id = s.store_zone_id
      JOIN stores st ON st.id = s.store_id
      WHERE ${curW.where} AND s.previous_zone_id IS NOT NULL
      GROUP BY s.store_id, st.name, st.code, s.previous_zone_id, pz.code, pz.name, pz.zone_type,
               s.store_zone_id, z.code, z.name, z.zone_type
      ORDER BY transition_count DESC
      LIMIT 200
    `, curW.params)).map((r) => ({ ...r, transition_count: Number(r.transition_count || 0) }));

    const transitions = rawTransitions.map((t) => ({
      ...t,
      id: `${t.store_id}-${t.from_zone_id}-${t.to_zone_id}`,
      direction: classifyDirection(t.from_zone_type, t.to_zone_type, t.from_zone, t.to_zone),
    }));

    const movementEvents = rawTransitions.reduce((acc, r) => acc + Number(r.transition_count || 0), 0);

    const movementTrend = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS date, COUNT(*) AS transitions
      FROM interaction_sessions s
      WHERE ${curW.where} AND s.previous_zone_id IS NOT NULL
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY date ASC
    `, curW.params)).map((r) => ({ ...r, transitions: Number(r.transitions || 0) }));

    const storeDailyTrends = (await adb.all(`
      SELECT s.store_id,
             substr(s.first_detected_at, 1, 10) AS date,
             COUNT(*) AS sessions,
             SUM(CASE WHEN s.previous_zone_id IS NOT NULL THEN 1 ELSE 0 END) AS transitions,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM interaction_sessions s
      WHERE ${curW.where}
      GROUP BY s.store_id, substr(s.first_detected_at, 1, 10)
      ORDER BY date ASC
    `, curW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      transitions: Number(r.transitions || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
    }));

    const storeWhere = ['st.deleted_at IS NULL'];
    const storeParams = [];
    if (filters.storeId) {
      storeWhere.push('st.id = ?');
      storeParams.push(filters.storeId);
    }

    const storeAttrSql = buildProductAttributeSql(filters, 'p');
    const storeAttrClause = storeAttrSql.clauses.length > 0 ? storeAttrSql.clauses.join(' AND ') : '1=1';
    const baseStores = await adb.all(`
      SELECT st.*,
             (SELECT COUNT(*) FROM store_zones z WHERE z.store_id = st.id AND z.deleted_at IS NULL) AS zone_count,
             (
               SELECT COUNT(DISTINCT r.id)
               FROM rfid_readers r
               LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
               LEFT JOIN store_zones rz_z ON rz_z.id = COALESCE(rza.store_zone_id, r.store_zone_id)
               WHERE r.deleted_at IS NULL AND r.is_active = 1
                 AND (r.store_id = st.id OR rz_z.store_id = st.id)
             ) AS reader_count,
             (
               SELECT COUNT(DISTINCT r.id)
               FROM rfid_readers r
               LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
               LEFT JOIN store_zones rz_z ON rz_z.id = COALESCE(rza.store_zone_id, r.store_zone_id)
               WHERE r.deleted_at IS NULL AND r.is_active = 1
                 AND r.status IN ('online', 'simulated')
                 AND (r.store_id = st.id OR rz_z.store_id = st.id)
             ) AS active_reader_count,
             (
               SELECT COUNT(DISTINCT p.id)
               FROM products p
               WHERE p.store_id = st.id AND p.deleted_at IS NULL AND p.is_active = 1
                 AND (${storeAttrClause})
             ) AS tagged_products
      FROM stores st
      WHERE ${storeWhere.join(' AND ')}
      ORDER BY st.id ASC
    `, [...storeAttrSql.params, ...storeParams]);

    const storeSessionAgg = (await adb.all(`
      SELECT s.store_id,
             COUNT(*) AS sessions,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
             SUM(CASE WHEN s.previous_zone_id IS NOT NULL THEN 1 ELSE 0 END) AS movement_events
      FROM interaction_sessions s
      WHERE ${curW.where}
      GROUP BY s.store_id
    `, curW.params)).map((r) => ({
      store_id: r.store_id,
      sessions: Number(r.sessions || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
      movement_events: Number(r.movement_events || 0),
    }));
    const storeAggMap = new Map(storeSessionAgg.map((r) => [r.store_id, r]));

    const stores = baseStores.map((st) => {
      const agg = storeAggMap.get(st.id) || { sessions: 0, avg_duration_sec: 0, movement_events: 0 };
      const zone_count = Number(st.zone_count || 0);
      const reader_count = Number(st.reader_count || 0);
      const active_reader_count = Number(st.active_reader_count || 0);
      const tagged_products = Number(st.tagged_products || 0);
      const activityStatus = !st.is_active
        ? 'inactive'
        : agg.sessions > 0 || active_reader_count > 0
          ? 'active'
          : 'idle';
      return {
        id: st.id,
        code: st.code,
        name: st.name,
        city: st.city,
        country: st.country,
        timezone: st.timezone,
        floor_area_sqm: st.floor_area_sqm,
        is_active: st.is_active,
        zone_count,
        reader_count,
        active_reader_count,
        tagged_products,
        sessions: agg.sessions,
        avg_duration_sec: agg.avg_duration_sec,
        movement_events: agg.movement_events,
        activity_status: activityStatus,
      };
    });

    const taggedGarments = stores.reduce((acc, s) => acc + Number(s.tagged_products || 0), 0);

    const readerWhere = ['r.deleted_at IS NULL', 'r.is_active = 1'];
    const readerParams = [];
    if (filters.storeId) {
      readerWhere.push('(r.store_id = ? OR rz_z.store_id = ?)');
      readerParams.push(filters.storeId, filters.storeId);
    }
    if (filters.readerId) {
      readerWhere.push('r.id = ?');
      readerParams.push(filters.readerId);
    }
    if (filters.dataSource === 'live') {
      readerWhere.push("r.pipeline = 'physical'");
    } else if (filters.dataSource === 'simulated') {
      readerWhere.push("r.pipeline = 'synthetic'");
    }

    const storeReaders = await adb.all(`
      SELECT r.id, r.reader_code, r.name, r.status, r.pipeline, r.is_live_hardware,
             ${groupConcatDistinct('COALESCE(rz_z.store_id, r.store_id)')} AS assigned_store_ids,
             ${groupConcatDistinct("rz_z.code || ' · ' || rz_z.name")} AS assigned_zones
      FROM rfid_readers r
      LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
      LEFT JOIN store_zones rz_z ON rz_z.id = COALESCE(rza.store_zone_id, r.store_zone_id)
      WHERE ${readerWhere.join(' AND ')}
      GROUP BY r.id, r.reader_code, r.name, r.status, r.pipeline, r.is_live_hardware
      ORDER BY r.reader_code ASC
    `, readerParams);

    const totalReaders = storeReaders.length;
    const activeReaders = storeReaders.filter((r) => r.status === 'online' || r.status === 'simulated').length;

    const recentActivity = await adb.all(`
      SELECT e.id, e.event_timestamp, e.tag_epc, e.store_id, e.pipeline, e.is_simulated,
             st.name AS store_name, st.code AS store_code,
             z.name AS zone_name, z.code AS zone_code,
             r.reader_code,
             p.name AS product_name, p.sku
      FROM rfid_events e
      JOIN stores st ON st.id = e.store_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
      LEFT JOIN products p ON p.id = e.product_id
      WHERE ${evW.where}
      ORDER BY e.event_timestamp DESC
      LIMIT 40
    `, evW.params);

    return {
      range,
      timezone,
      totalSessions,
      summary: {
        totalStores: stores.length,
        taggedGarments,
        qualifiedInteractions: totalSessions,
        avgDurationSec,
        activeReaders,
        totalReaders,
        movementEvents,
      },
      stores,
      storeReaders,
      storeDailyTrends,
      recentActivity,
      layoutNote: 'StyleHub Fashion Store zones (Z01–Z11) scaled by garment interaction sessions; not confirmed physical reader coverage.',
      zones: enrichedZones,
      transitions,
      movementTrend,
    };
  }

  async function getBusinessIntelligence(rawFilters, authUser) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    const timezone = await resolveBoutiqueTimezoneContext(filters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const curW = buildSessionWhere(filters, range.startIso, range.endIso, 's');

    const temporal = await computeLocalTemporalStats(curW.where, curW.params);
    const weekdayVsWeekend = temporal.weekdayVsWeekend;
    const matrix = temporal.timeOfDayMatrix;

    const daily = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 10) AS period, COUNT(*) AS sessions, ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY substr(s.first_detected_at, 1, 10) ORDER BY period ASC
    `, curW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0), avg_duration_sec: Number(r.avg_duration_sec || 0) }));

    const biWeekExpr = adb.dialect === 'postgres'
      ? `to_char(s.first_detected_at::timestamptz, 'IYYY-"W"IW')`
      : `strftime('%Y-W%W', s.first_detected_at)`;
    const weekly = (await adb.all(`
      SELECT ${biWeekExpr} AS period, COUNT(*) AS sessions, ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY ${biWeekExpr} ORDER BY period ASC
    `, curW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0), avg_duration_sec: Number(r.avg_duration_sec || 0) }));

    const monthly = (await adb.all(`
      SELECT substr(s.first_detected_at, 1, 7) AS period, COUNT(*) AS sessions, ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
      FROM interaction_sessions s WHERE ${curW.where}
      GROUP BY substr(s.first_detected_at, 1, 7) ORDER BY period ASC
    `, curW.params)).map((r) => ({ ...r, sessions: Number(r.sessions || 0), avg_duration_sec: Number(r.avg_duration_sec || 0) }));

    const storeComparison = (await adb.all(`
      SELECT st.id, st.code, st.name, st.timezone,
             COUNT(s.id) AS sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
             COUNT(DISTINCT s.product_id) AS active_products,
             COUNT(DISTINCT s.product_id) AS active_dresses
      FROM stores st
      LEFT JOIN interaction_sessions s ON s.store_id = st.id AND (${curW.where})
      WHERE st.deleted_at IS NULL
        ${filters.storeId ? 'AND st.id = ?' : ''}
      GROUP BY st.id, st.code, st.name, st.timezone
      ORDER BY sessions DESC
    `, filters.storeId ? [...curW.params, filters.storeId] : curW.params)).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
      active_products: Number(r.active_products || 0),
      active_dresses: Number(r.active_dresses || 0),
    }));

    const executive = await getExecutiveDashboard(rawFilters, authUser);

    return {
      range,
      timezone,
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

  async function getPowerBiWorkspaceData(rawFilters = {}, authUser = null) {
    const filters = applyUserStoreScope(rawFilters, authUser);
    return withBiCache('bi-workspace', { rawFilters, storeId: filters.storeId }, async () => {
      const timezone = await resolveBoutiqueTimezoneContext(filters);
      const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
      const curS = buildSessionWhere(filters, range.startIso, range.endIso, 's');
      const prevS = buildSessionWhere(filters, range.prevStartIso, range.prevEndIso, 's');
      const curE = buildEventWhere(filters, range.startIso, range.endIso, 'e');

      const prodAttr = buildProductAttributeSql(filters, 'p');
      const prodFilterJoin = prodAttr.clauses.length > 0 ? `AND ${prodAttr.clauses.join(' AND ')}` : '';
      const prodFilterParams = prodAttr.params;

      // 1. Core Engagement & POS Summary
      const sessSummary = await adb.get(`
        SELECT
          COUNT(*) AS "totalSessions",
          ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDurationSec",
          COUNT(DISTINCT s.rfid_tag_id) AS "uniqueEpcs",
          SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS "triedSessions"
        FROM interaction_sessions s
        WHERE ${curS.where}
      `, curS.params);

      const prevSessSummary = await adb.get(`
        SELECT COUNT(*) AS "totalSessions", ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDurationSec"
        FROM interaction_sessions s
        WHERE ${prevS.where}
      `, prevS.params);

      const evSummary = await adb.get(`
        SELECT COUNT(*) AS "totalDetections", COUNT(DISTINCT e.tag_epc) AS "uniqueEpcs"
        FROM rfid_events e
        WHERE ${curE.where}
      `, curE.params);

      const biDataSourcePosClause =
        filters.dataSource === 'live' || filters.dataSource === 'physical'
          ? 'AND pt.is_simulated = 0'
          : filters.dataSource === 'simulated'
            ? 'AND pt.is_simulated = 1'
            : filters.dataSource === 'imported'
              ? "AND pt.data_source = 'imported'"
              : '';
      const biDataSourceMirClause =
        filters.dataSource === 'live' || filters.dataSource === 'physical'
          ? 'AND ms.is_simulated = 0'
          : filters.dataSource === 'simulated'
            ? 'AND ms.is_simulated = 1'
            : '';
      const biDataSourceMeClause =
        filters.dataSource === 'live' || filters.dataSource === 'physical'
          ? 'AND me.is_simulated = 0'
          : filters.dataSource === 'simulated'
            ? 'AND me.is_simulated = 1'
            : '';
      const biDataSourceEvClause =
        filters.dataSource === 'live' || filters.dataSource === 'physical'
          ? 'AND e.is_simulated = 0'
          : filters.dataSource === 'simulated'
            ? 'AND e.is_simulated = 1'
            : '';

      const mirrorAgg = await adb.get(`
        SELECT
          COUNT(*) AS "mirrorSessions",
          COUNT(DISTINCT ms.rfid_tag_id) AS "mirrorUniqueGarments",
          ${round1('COALESCE(AVG(ms.duration_sec), 0)')} AS "mirrorAvgDurationSec"
        FROM mirror_sessions ms
        JOIN products p ON p.id = ms.product_id
        WHERE ms.session_start >= ? AND ms.session_start <= ?
          ${filters.storeId ? 'AND ms.store_id = ?' : ''}
          ${biDataSourceMirClause}
          ${prodFilterJoin}
      `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams]);

      const posAgg = await adb.get(`
        SELECT
          COUNT(*) AS "posTransactionsCount",
          COALESCE(SUM(pt.quantity), 0) AS "posUnitsSold",
          COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.quantity ELSE 0 END), 0) AS "posGrossUnits",
          COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.quantity) ELSE 0 END), 0) AS "posReturnedUnits",
          COALESCE(SUM(pt.amount), 0) AS "posRevenueInr",
          COALESCE(SUM(CASE WHEN pt.quantity > 0 THEN pt.amount ELSE 0 END), 0) AS "posGrossRevenueInr",
          COALESCE(SUM(CASE WHEN pt.quantity < 0 THEN ABS(pt.amount) ELSE 0 END), 0) AS "posReturnedAmountInr"
        FROM pos_transactions pt
        JOIN products p ON p.id = pt.product_id
        WHERE pt.purchased_at >= ? AND pt.purchased_at <= ?
          ${filters.storeId ? 'AND pt.store_id = ?' : ''}
          ${biDataSourcePosClause}
          ${prodFilterJoin}
      `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams]);

      const prevPosAgg = await adb.get(`
        SELECT COALESCE(SUM(pt.quantity), 0) AS "posUnitsSold", COALESCE(SUM(pt.amount), 0) AS "posRevenueInr"
        FROM pos_transactions pt
        JOIN products p ON p.id = pt.product_id
        WHERE pt.purchased_at >= ? AND pt.purchased_at <= ?
          ${filters.storeId ? 'AND pt.store_id = ?' : ''}
          ${biDataSourcePosClause}
          ${prodFilterJoin}
      `, [range.prevStartIso, range.prevEndIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams]);

      // 2. Department × Category Matrix + Mirror + POS Sales (keyed by dept|demographic|categoryId to prevent double-counting)
      const deptKeyExpr = `CASE WHEN COALESCE(p.demographic_group, p.department) IN ('boys', 'girls', 'baby', 'kids') THEN 'kids' ELSE p.department END`;
      const demoKeyExpr = `COALESCE(p.demographic_group, p.department)`;

      const posByCatMap = new Map(
        (await adb.all(`
          SELECT
            ${deptKeyExpr} AS "mainDepartment",
            ${demoKeyExpr} AS demographic,
            p.category_id,
            COALESCE(SUM(pt.quantity), 0) AS units,
            COALESCE(SUM(pt.amount), 0) AS rev
          FROM pos_transactions pt
          JOIN products p ON p.id = pt.product_id
          WHERE pt.purchased_at >= ? AND pt.purchased_at <= ?
            ${filters.storeId ? 'AND pt.store_id = ?' : ''}
            ${biDataSourcePosClause}
            ${prodFilterJoin}
          GROUP BY ${deptKeyExpr}, ${demoKeyExpr}, p.category_id
        `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams]))
          .map((r) => [`${r.mainDepartment}|${r.demographic}|${r.category_id}`, r])
      );
      const mirByCatMap = new Map(
        (await adb.all(`
          SELECT
            ${deptKeyExpr} AS "mainDepartment",
            ${demoKeyExpr} AS demographic,
            p.category_id,
            COUNT(*) AS sessions
          FROM mirror_sessions ms
          JOIN products p ON p.id = ms.product_id
          WHERE ms.session_start >= ? AND ms.session_start <= ?
            ${filters.storeId ? 'AND ms.store_id = ?' : ''}
            ${biDataSourceMirClause}
            ${prodFilterJoin}
          GROUP BY ${deptKeyExpr}, ${demoKeyExpr}, p.category_id
        `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams]))
          .map((r) => [`${r.mainDepartment}|${r.demographic}|${r.category_id}`, Number(r.sessions || 0)])
      );

      const matrixRows = (await adb.all(`
        SELECT
          ${deptKeyExpr} AS "mainDepartment",
          ${demoKeyExpr} AS demographic,
          c.id AS "categoryId",
          c.name AS "categoryName",
          COUNT(s.id) AS sessions,
          COUNT(DISTINCT s.rfid_tag_id) AS "uniqueEpcs",
          ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDurationSec",
          SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS "triedSessions"
        FROM interaction_sessions s
        JOIN products p ON p.id = s.product_id
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${curS.where}
        GROUP BY ${deptKeyExpr}, ${demoKeyExpr}, c.id, c.name
        ORDER BY sessions DESC
        LIMIT 80
      `, curS.params)).map((r) => {
        const sessions = Number(r.sessions || 0);
        const compositeKey = `${r.mainDepartment}|${r.demographic}|${r.categoryId}`;
        const pos = posByCatMap.get(compositeKey);
        const posUnits = Number(pos?.units || 0);
        return {
          ...r,
          sessions,
          uniqueEpcs: Number(r.uniqueEpcs || 0),
          avgDurationSec: Number(r.avgDurationSec || 0),
          triedSessions: Number(r.triedSessions || 0),
          mirrorSessions: Number(mirByCatMap.get(compositeKey) || 0),
          posUnitsSold: posUnits,
          posRevenueInr: Number(pos?.rev || 0),
          conversionPct: sessions > 0 ? Number(((posUnits / sessions) * 100).toFixed(1)) : 0,
        };
      });

      // 3. Stacked Category Composition by 3 Main Departments (Top 10 categories)
      const topCatNames = [...new Set(matrixRows.map((m) => m.categoryName))].slice(0, 10);
      const stackedDepartments = {
        labels: topCatNames,
        datasets: [
          {
            label: "Men's Wear",
            color: '#6366F1',
            data: topCatNames.map((cn) => matrixRows.filter((m) => m.categoryName === cn && m.mainDepartment === 'men').reduce((a, b) => a + b.sessions, 0)),
          },
          {
            label: "Women's Wear",
            color: '#2864DD',
            data: topCatNames.map((cn) => matrixRows.filter((m) => m.categoryName === cn && m.mainDepartment === 'women').reduce((a, b) => a + b.sessions, 0)),
          },
          {
            label: "Kids' Wear",
            color: '#DA911F',
            data: topCatNames.map((cn) => matrixRows.filter((m) => m.categoryName === cn && m.mainDepartment === 'kids').reduce((a, b) => a + b.sessions, 0)),
          },
        ],
      };

      // 4. Engagement vs POS Sales Scatter Products
      const posByProdMap = new Map(
        (await adb.all(`
          SELECT pt.product_id, COALESCE(SUM(pt.quantity), 0) AS units, COALESCE(SUM(pt.amount), 0) AS rev
          FROM pos_transactions pt
          JOIN products p ON p.id = pt.product_id
          WHERE pt.purchased_at >= ? AND pt.purchased_at <= ?
            AND pt.product_id IS NOT NULL
            ${filters.storeId ? 'AND pt.store_id = ?' : ''}
            ${biDataSourcePosClause}
            ${prodFilterJoin}
          GROUP BY pt.product_id
        `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : []), ...prodFilterParams])).map((r) => [r.product_id, r])
      );

      const scatterProducts = (await adb.all(`
        SELECT
          p.id, p.sku, p.name,
          CASE WHEN COALESCE(p.demographic_group, p.department) IN ('boys', 'girls', 'baby', 'kids') THEN 'kids' ELSE p.department END AS department,
          COALESCE(p.demographic_group, p.department) AS demographic,
          c.name AS "categoryName",
          COALESCE(p.color, p.dress_color) AS color,
          COALESCE(p.size, p.dress_size) AS size,
          COALESCE(p.selling_price_inr, p.price_inr, 0) AS "sellingPriceInr",
          COUNT(s.id) AS sessions,
          COUNT(DISTINCT s.rfid_tag_id) AS "uniqueEpcs",
          ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDwellSec",
          SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS "triedSessions"
        FROM interaction_sessions s
        JOIN products p ON p.id = s.product_id
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${curS.where}
        GROUP BY p.id, p.sku, p.name, p.demographic_group, p.department, c.name,
                 p.color, p.dress_color, p.size, p.dress_size, p.selling_price_inr, p.price_inr
        ORDER BY sessions DESC
        LIMIT 80
      `, curS.params)).map((r) => {
        const pos = posByProdMap.get(r.id);
        return {
          ...r,
          sellingPriceInr: Number(r.sellingPriceInr || 0),
          sessions: Number(r.sessions || 0),
          uniqueEpcs: Number(r.uniqueEpcs || 0),
          avgDwellSec: Number(r.avgDwellSec || 0),
          triedSessions: Number(r.triedSessions || 0),
          posUnitsSold: Number(pos?.units || 0),
          posRevenueInr: Number(pos?.rev || 0),
        };
      });

      // 5. Duration Histogram
      const histRow = await adb.get(`
        SELECT
          SUM(CASE WHEN s.duration_sec <= 15 THEN 1 ELSE 0 END) AS b_0_15,
          SUM(CASE WHEN s.duration_sec > 15 AND s.duration_sec <= 30 THEN 1 ELSE 0 END) AS b_16_30,
          SUM(CASE WHEN s.duration_sec > 30 AND s.duration_sec <= 60 THEN 1 ELSE 0 END) AS b_31_60,
          SUM(CASE WHEN s.duration_sec > 60 AND s.duration_sec <= 120 THEN 1 ELSE 0 END) AS b_61_120,
          SUM(CASE WHEN s.duration_sec > 120 AND s.duration_sec <= 240 THEN 1 ELSE 0 END) AS b_121_240,
          SUM(CASE WHEN s.duration_sec > 240 THEN 1 ELSE 0 END) AS b_240_plus
        FROM interaction_sessions s
        WHERE ${curS.where}
      `, curS.params);

      const durationHistogram = [
        { bucket: '0–15s', minSec: 0, maxSec: 15, count: Number(histRow?.b_0_15 || 0) },
        { bucket: '16–30s', minSec: 16, maxSec: 30, count: Number(histRow?.b_16_30 || 0) },
        { bucket: '31–60s', minSec: 31, maxSec: 60, count: Number(histRow?.b_31_60 || 0) },
        { bucket: '61–120s', minSec: 61, maxSec: 120, count: Number(histRow?.b_61_120 || 0) },
        { bucket: '121–240s', minSec: 121, maxSec: 240, count: Number(histRow?.b_121_240 || 0) },
        { bucket: '240s+', minSec: 241, maxSec: 99999, count: Number(histRow?.b_240_plus || 0) },
      ];

      // 6. Store Zone × Hour Heatmap
      const hourExpr = adb.dialect === 'postgres'
        ? "EXTRACT(HOUR FROM s.first_detected_at::timestamptz)::int"
        : "CAST(strftime('%H', s.first_detected_at) AS INTEGER)";
      const zoneHourRows = await adb.all(`
        SELECT z.id AS "zoneId", z.code AS "zoneCode", z.name AS "zoneName",
               ${hourExpr} AS hour,
               COUNT(*) AS sessions
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        WHERE ${curS.where}
        GROUP BY z.id, z.code, z.name, ${hourExpr}
      `, curS.params);

      const zoneHeatMap = new Map();
      for (const r of zoneHourRows) {
        if (!zoneHeatMap.has(r.zoneId)) {
          zoneHeatMap.set(r.zoneId, {
            zoneId: r.zoneId,
            zoneCode: r.zoneCode,
            zoneName: r.zoneName,
            totalSessions: 0,
            hours: {},
          });
        }
        const entry = zoneHeatMap.get(r.zoneId);
        const hr = Number(r.hour || 0);
        entry.totalSessions += Number(r.sessions || 0);
        entry.hours[hr] = (entry.hours[hr] || 0) + Number(r.sessions || 0);
      }
      const zoneHeatmap = [...zoneHeatMap.values()].sort((a, b) => b.totalSessions - a.totalSessions);

      // 7. Colour & Size Breakdown with POS units
      const colorAnalysis = (await adb.all(`
        SELECT COALESCE(p.color, p.dress_color) AS color,
               COUNT(s.id) AS sessions,
               COUNT(DISTINCT s.rfid_tag_id) AS "uniqueEpcs",
               ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDwellSec"
        FROM interaction_sessions s
        JOIN products p ON p.id = s.product_id
        WHERE ${curS.where} AND COALESCE(p.color, p.dress_color) IS NOT NULL
        GROUP BY COALESCE(p.color, p.dress_color)
        ORDER BY sessions DESC
        LIMIT 24
      `, curS.params)).map((r) => ({
        ...r,
        sessions: Number(r.sessions || 0),
        uniqueEpcs: Number(r.uniqueEpcs || 0),
        avgDwellSec: Number(r.avgDwellSec || 0),
      }));

      const sizeAnalysis = (await adb.all(`
        SELECT COALESCE(p.size, p.dress_size) AS size,
               COUNT(s.id) AS sessions,
               COUNT(DISTINCT s.rfid_tag_id) AS "uniqueEpcs",
               ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS "avgDwellSec"
        FROM interaction_sessions s
        JOIN products p ON p.id = s.product_id
        WHERE ${curS.where} AND COALESCE(p.size, p.dress_size) IS NOT NULL
        GROUP BY COALESCE(p.size, p.dress_size)
        ORDER BY sessions DESC
        LIMIT 20
      `, curS.params)).map((r) => ({
        ...r,
        sessions: Number(r.sessions || 0),
        uniqueEpcs: Number(r.uniqueEpcs || 0),
        avgDwellSec: Number(r.avgDwellSec || 0),
      }));

      // 8. RFID Reader Fleet Breakdown + Smart Mirror Breakdown
      const rfidBreakdown = (await adb.all(`
        SELECT r.id AS "readerId", r.reader_code AS "readerCode", r.name AS "readerName",
               r.status, r.is_live_hardware AS "isLiveHardware",
               z.id AS "zoneId", z.code AS "zoneCode", z.name AS "zoneName",
               COUNT(CASE WHEN e.status = 'processed' THEN 1 END) AS "processedReads",
               COUNT(CASE WHEN e.status = 'duplicate' OR e.raw_event_type = 'TAG_REPEATED' THEN 1 END) AS "repeatedReads",
               COUNT(DISTINCT e.tag_epc) AS "uniqueEpcs",
               ${round1('AVG(e.rssi)')} AS "avgRssi"
        FROM rfid_readers r
        LEFT JOIN store_zones z ON z.id = r.store_zone_id
        LEFT JOIN rfid_events e ON e.rfid_reader_id = r.id
          AND e.event_timestamp >= ? AND e.event_timestamp <= ?
          ${biDataSourceEvClause}
        WHERE r.deleted_at IS NULL AND r.is_active = 1 AND r.reader_code NOT ${likeOp} 'Mirror%'
          ${filters.storeId ? 'AND r.store_id = ?' : ''}
        GROUP BY r.id, r.reader_code, r.name, r.status, r.is_live_hardware, z.id, z.code, z.name
        ORDER BY "processedReads" DESC, r.reader_code ASC
      `, [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : [])])).map((r) => ({
        ...r,
        processedReads: Number(r.processedReads || 0),
        repeatedReads: Number(r.repeatedReads || 0),
        uniqueEpcs: Number(r.uniqueEpcs || 0),
        avgRssi: r.avgRssi !== null ? Number(r.avgRssi) : null,
      }));

      const meParamsBase = [range.startIso, range.endIso, ...(filters.storeId ? [filters.storeId] : [])];
      const meRangeWhere = `AND me.event_timestamp >= ? AND me.event_timestamp <= ? ${filters.storeId ? 'AND me.store_id = ?' : ''} ${biDataSourceMeClause}`;
      const mirrorBreakdown = (await adb.all(`
        SELECT r.id AS "mirrorId", r.reader_code AS "mirrorCode", r.name AS "mirrorName", r.status,
               COUNT(DISTINCT ms.id) AS "totalSessions",
               COUNT(DISTINCT ms.rfid_tag_id) AS "uniqueGarments",
               ${round1('COALESCE(AVG(ms.duration_sec), 0)')} AS "avgDurationSec",
               (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('PRODUCT_DETAILS_SHOWN','PRODUCT_INFO_VIEWED') ${meRangeWhere}) AS "productDetailsShown",
               (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('SIZE_SELECTED','SIZE_SELECT') ${meRangeWhere}) AS "sizeSelections",
               (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('COLOUR_SELECTED','COLOUR_SELECT') ${meRangeWhere}) AS "colourSelections",
               (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('SIMILAR_ITEM_VIEWED','RECOMMENDATION_VIEW') ${meRangeWhere}) AS "recommendationClicks"
        FROM rfid_readers r
        LEFT JOIN mirror_sessions ms ON ms.mirror_code = r.reader_code
          AND ms.session_start >= ? AND ms.session_start <= ?
          ${filters.storeId ? 'AND ms.store_id = ?' : ''}
          ${biDataSourceMirClause}
        WHERE r.deleted_at IS NULL AND r.is_active = 1 AND (r.reader_code ${likeOp} 'Mirror%' OR r.model ${likeOp} '%Mirror%')
          ${filters.storeId ? 'AND r.store_id = ?' : ''}
        GROUP BY r.id, r.reader_code, r.name, r.status
        ORDER BY r.reader_code ASC
      `, [
        ...meParamsBase, ...meParamsBase, ...meParamsBase, ...meParamsBase,
        range.startIso, range.endIso,
        ...(filters.storeId ? [filters.storeId] : []),
        ...(filters.storeId ? [filters.storeId] : []),
      ])).map((r) => ({
        ...r,
        totalSessions: Number(r.totalSessions || 0),
        uniqueGarments: Number(r.uniqueGarments || 0),
        avgDurationSec: Number(r.avgDurationSec || 0),
        productDetailsShown: Number(r.productDetailsShown || 0),
        sizeSelections: Number(r.sizeSelections || 0),
        colourSelections: Number(r.colourSelections || 0),
        recommendationClicks: Number(r.recommendationClicks || 0),
      }));

      // 9. Decomposition Tree (Store -> Department -> Category -> Product)
      const deptTotalsMap = { men: 0, women: 0, kids: 0 };
      for (const m of matrixRows) deptTotalsMap[m.mainDepartment] = (deptTotalsMap[m.mainDepartment] || 0) + m.sessions;
      const decompositionTree = {
        label: 'Store Selection',
        totalSessions: Number(sessSummary?.totalSessions || 0),
        children: ['women', 'men', 'kids'].map((deptKey) => {
          const deptLabel = deptKey === 'men' ? "Men's Wear" : deptKey === 'women' ? "Women's Wear" : "Kids' Wear";
          const catRowsForDept = matrixRows.filter((m) => m.mainDepartment === deptKey);
          const catMap = new Map();
          for (const cr of catRowsForDept) {
            if (!catMap.has(cr.categoryName)) catMap.set(cr.categoryName, { categoryId: cr.categoryId, label: cr.categoryName, totalSessions: 0 });
            catMap.get(cr.categoryName).totalSessions += cr.sessions;
          }
          const topCats = [...catMap.values()].sort((a, b) => b.totalSessions - a.totalSessions).slice(0, 6);
          return {
            key: deptKey,
            label: deptLabel,
            totalSessions: deptTotalsMap[deptKey] || 0,
            children: topCats.map((tc) => ({
              key: `${deptKey}:${tc.categoryId}`,
              categoryId: tc.categoryId,
              label: tc.label,
              totalSessions: tc.totalSessions,
              children: scatterProducts
                .filter((sp) => sp.department === deptKey && sp.categoryName === tc.label)
                .slice(0, 4)
                .map((sp) => ({
                  key: sp.sku,
                  productId: sp.id,
                  label: sp.name,
                  sku: sp.sku,
                  totalSessions: sp.sessions,
                })),
            })),
          };
        }),
      };

      // 10. Applicable-only Filter Options (pruned strictly to >0 records in date range)
      const baseRangeW = `s.first_detected_at >= ? AND s.first_detected_at <= ?`;
      const appDepts = (await adb.all(`
        SELECT DISTINCT CASE WHEN COALESCE(p.demographic_group, p.department) IN ('boys','girls','baby','kids') THEN 'kids' ELSE p.department END AS value
        FROM interaction_sessions s JOIN products p ON p.id = s.product_id
        WHERE ${baseRangeW} AND p.deleted_at IS NULL
      `, [range.startIso, range.endIso])).map((r) => r.value);

      const appCategories = (await adb.all(`
        SELECT c.id, c.name, c.department, COUNT(s.id) AS sessions
        FROM interaction_sessions s
        JOIN products p ON p.id = s.product_id
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${baseRangeW} AND p.deleted_at IS NULL
        GROUP BY c.id, c.name, c.department HAVING COUNT(s.id) > 0 ORDER BY sessions DESC
      `, [range.startIso, range.endIso])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

      const appColors = (await adb.all(`
        SELECT COALESCE(p.color, p.dress_color) AS value, COUNT(s.id) AS sessions
        FROM interaction_sessions s JOIN products p ON p.id = s.product_id
        WHERE ${baseRangeW} AND COALESCE(p.color, p.dress_color) IS NOT NULL
        GROUP BY COALESCE(p.color, p.dress_color) HAVING COUNT(s.id) > 0 ORDER BY sessions DESC
      `, [range.startIso, range.endIso])).map((r) => r.value);

      const appSizes = (await adb.all(`
        SELECT COALESCE(p.size, p.dress_size) AS value, COUNT(s.id) AS sessions
        FROM interaction_sessions s JOIN products p ON p.id = s.product_id
        WHERE ${baseRangeW} AND COALESCE(p.size, p.dress_size) IS NOT NULL
        GROUP BY COALESCE(p.size, p.dress_size) HAVING COUNT(s.id) > 0 ORDER BY sessions DESC
      `, [range.startIso, range.endIso])).map((r) => r.value);

      const appZones = (await adb.all(`
        SELECT z.id, z.code, z.name, COUNT(s.id) AS sessions
        FROM interaction_sessions s JOIN store_zones z ON z.id = s.store_zone_id
        WHERE ${baseRangeW}
        GROUP BY z.id, z.code, z.name HAVING COUNT(s.id) > 0 ORDER BY sessions DESC
      `, [range.startIso, range.endIso])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

      const appReaders = (await adb.all(`
        SELECT r.id, r.reader_code, r.name, COUNT(e.id) AS events
        FROM rfid_events e JOIN rfid_readers r ON r.id = e.rfid_reader_id
        WHERE e.event_timestamp >= ? AND e.event_timestamp <= ? AND r.deleted_at IS NULL
        GROUP BY r.id, r.reader_code, r.name HAVING COUNT(e.id) > 0 ORDER BY events DESC
      `, [range.startIso, range.endIso])).map((r) => ({ ...r, events: Number(r.events || 0) }));

      return {
        range,
        timezone,
        summary: {
          totalSessions: Number(sessSummary?.totalSessions || 0),
          totalDetections: Number(evSummary?.totalDetections || 0),
          uniqueEpcs: Number(evSummary?.uniqueEpcs || sessSummary?.uniqueEpcs || 0),
          avgDurationSec: Number(sessSummary?.avgDurationSec || 0),
          triedSessions: Number(sessSummary?.triedSessions || 0),
          mirrorSessions: Number(mirrorAgg?.mirrorSessions || 0) > 0 ? Number(mirrorAgg.mirrorSessions) : null,
          mirrorUniqueGarments: Number(mirrorAgg?.mirrorUniqueGarments || 0) > 0 ? Number(mirrorAgg.mirrorUniqueGarments) : null,
          mirrorAvgDurationSec: Number(mirrorAgg?.mirrorSessions || 0) > 0 ? Number(mirrorAgg.mirrorAvgDurationSec) : null,
          posTransactionsCount: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posTransactionsCount) : null,
          posUnitsSold: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posUnitsSold) : null,
          posGrossUnits: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posGrossUnits) : null,
          posReturnedUnits: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posReturnedUnits) : null,
          posRevenueInr: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posRevenueInr) : null,
          posGrossRevenueInr: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posGrossRevenueInr) : null,
          posReturnedAmountInr: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(posAgg.posReturnedAmountInr) : null,
          posNetRevenueInr: Number(posAgg?.posTransactionsCount || 0) > 0 ? Number(Math.max(0, Number(posAgg.posGrossRevenueInr || 0) - Number(posAgg.posReturnedAmountInr || 0)).toFixed(2)) : null,
          prevPeriod: {
            totalSessions: Number(prevSessSummary?.totalSessions || 0),
            avgDurationSec: Number(prevSessSummary?.avgDurationSec || 0),
            posUnitsSold: Number(prevPosAgg?.posUnitsSold || 0),
            posRevenueInr: Number(prevPosAgg?.posRevenueInr || 0),
          },
        },
        matrixRows,
        stackedDepartments,
        scatterProducts,
        durationHistogram,
        zoneHeatmap,
        colorAnalysis,
        sizeAnalysis,
        rfidBreakdown,
        mirrorBreakdown,
        decompositionTree,
        applicableFilters: {
          departments: appDepts,
          categories: appCategories,
          colors: appColors,
          sizes: appSizes,
          zones: appZones,
          readers: appReaders,
        },
      };
    });
  }

  async function getBiDrillThrough(entityType, entityId, rawFilters = {}, authUser = null) {
    const type = String(entityType || '').trim().toLowerCase();
    const id = String(entityId || '').trim();
    const numId = Number.isInteger(Number(id)) && Number(id) > 0 ? Number(id) : -1;
    const scopedFilters = { ...rawFilters };
    let entityMeta = null;

    if (type === 'department') {
      scopedFilters.department = id;
      entityMeta = {
        type: 'department',
        id,
        title: id === 'men' ? "Men's Wear" : id === 'women' ? "Women's Wear" : id === 'kids' ? "Kids' Wear" : id,
        subtitle: 'Department Drill-Through Report',
      };
    } else if (type === 'category') {
      scopedFilters.categoryId = numId;
      const cat = await adb.get('SELECT id, name, department FROM product_categories WHERE id = ?', [numId]);
      entityMeta = {
        type: 'category',
        id,
        title: cat?.name || `Category #${id}`,
        subtitle: `Category Drill-Through · ${cat?.department || ''}`,
      };
    } else if (type === 'product') {
      scopedFilters.productId = numId;
      const prod = await adb.get('SELECT id, sku, name, department FROM products WHERE id = ?', [numId]);
      entityMeta = {
        type: 'product',
        id,
        title: prod?.name || `Product #${id}`,
        subtitle: prod ? `SKU ${prod.sku} · Product Drill-Through` : 'Product Drill-Through',
      };
    } else if (type === 'zone') {
      scopedFilters.zoneId = numId;
      const z = await adb.get('SELECT id, code, name FROM store_zones WHERE id = ? OR code = ?', [numId, id]);
      if (z) scopedFilters.zoneId = z.id;
      entityMeta = {
        type: 'zone',
        id,
        title: z ? `${z.code} — ${z.name}` : `Zone ${id}`,
        subtitle: 'Store Zone Telemetry Drill-Through',
      };
    } else if (type === 'reader') {
      const r = await adb.get('SELECT id, reader_code, name FROM rfid_readers WHERE id = ? OR reader_code = ?', [numId, id]);
      if (r) scopedFilters.readerId = r.id;
      entityMeta = {
        type: 'reader',
        id,
        title: r ? `${r.reader_code} — ${r.name}` : `Reader ${id}`,
        subtitle: 'RFID Reader Telemetry Drill-Through (Simulated)',
      };
    } else if (type === 'mirror') {
      const r = await adb.get('SELECT id, reader_code, name FROM rfid_readers WHERE id = ? OR reader_code = ?', [numId, id]);
      if (r) scopedFilters.readerId = r.id;
      scopedFilters.deviceType = 'smart_mirror';
      entityMeta = {
        type: 'mirror',
        id,
        title: r ? `${r.reader_code} — Smart Mirror` : `Mirror ${id}`,
        subtitle: 'Interactive Smart Mirror Drill-Through (Simulated)',
      };
    } else {
      return null;
    }

    const workspace = await getPowerBiWorkspaceData(scopedFilters, authUser);
    const prodReport = await getProductIntelligence(scopedFilters, authUser);
    return {
      entity: entityMeta,
      workspace,
      products: (prodReport.products || []).slice(0, 40),
    };
  }

  function mapRawZoneCodeToAreaCode(rawCode, deptHint = '') {
    const c = String(rawCode || '').toUpperCase();
    const d = String(deptHint || '').toLowerCase();
    if (c === 'Z01' || c === 'MEN') return 'MEN';
    if (c === 'Z02' || c === 'WOMEN') return 'WOMEN';
    if (c === 'Z07' || c === 'Z08' || c === 'Z09' || c === 'KIDS') return 'KIDS';
    if (c === 'Z03' || c === 'Z04' || c === 'Z10' || c === 'TRIAL') return 'TRIAL';
    if (c === 'Z06' || c === 'BILLING') return 'BILLING';
    if (c === 'Z05') {
      if (d === 'men') return 'MEN';
      if (d === 'boys' || d === 'girls' || d === 'baby' || d === 'kids') return 'KIDS';
      return 'WOMEN';
    }
    if (c === 'Z11') return null; // Stockroom omitted from simplified 5-area floor plan (history preserved in DB)
    return null;
  }

  async function ensureTrialRoomsSynced(storeId) {
    try {
      const z04 = await adb.get(`SELECT id FROM store_zones WHERE store_id = ? AND code = 'Z04' AND deleted_at IS NULL LIMIT 1`, [storeId]);
      const insertRoomSql = `
        INSERT INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
        VALUES (?, ?, ?, ?, ?, 'Available')
        ON CONFLICT DO NOTHING
      `;
      for (const [rc, rn, mc] of [
        ['TR-01', 'Trial Room 01', 'Mirror-01'],
        ['TR-02', 'Trial Room 02', 'Mirror-02'],
        ['TR-03', 'Trial Room 03', 'Mirror-03'],
      ]) {
        await adb.run(insertRoomSql, [rc, rn, mc, storeId, z04?.id || null]);
      }
    } catch {
      // Safe no-op if migration not present
    }
  }

  async function getDigitalTwinState(rawFilters = {}, authUser = null) {
    const baseFilters = applyUserStoreScope(rawFilters, authUser);
    const allStores = await adb.all(`
      SELECT id, code, name, city, country, timezone, floor_area_sqm, is_active
      FROM stores
      WHERE deleted_at IS NULL
      ORDER BY id ASC
    `);

    const activeStore =
      allStores.find((s) => String(s.id) === String(baseFilters.storeId)) || allStores[0] || null;

    if (!activeStore) {
      return { store: null, stores: [], summary: {}, zones: [], departmentSessions: [], trialRooms: [], smartMirrors: [], billing: {}, readers: [], garmentNodes: [], movementArcs: [], recentEvents: [] };
    }

    await ensureTrialRoomsSynced(activeStore.id);

    const scopedFilters = {
      ...baseFilters,
      storeId: activeStore.id,
    };
    const timezone = await resolveBoutiqueTimezoneContext(scopedFilters);
    const range = resolveDateRange(rawFilters, timezone.primaryTimezone);
    const hourFrom = rawFilters.hourFrom !== undefined && rawFilters.hourFrom !== '' ? Math.max(0, Math.min(23, Number(rawFilters.hourFrom))) : 0;
    const hourTo = rawFilters.hourTo !== undefined && rawFilters.hourTo !== '' ? Math.max(0, Math.min(23, Number(rawFilters.hourTo))) : 23;
    const hasHourFilter = rawFilters.hourFrom !== undefined || rawFilters.hourTo !== undefined;
    const hourClauseSess = hasHourFilter
      ? (adb.dialect === 'postgres'
        ? ` AND EXTRACT(HOUR FROM s.first_detected_at::timestamptz)::int BETWEEN ? AND ?`
        : ` AND CAST(strftime('%H', s.first_detected_at) AS INTEGER) BETWEEN ? AND ?`)
      : '';
    const hourParams = hasHourFilter ? [Math.min(hourFrom, hourTo), Math.max(hourFrom, hourTo)] : [];
    const heatmapMetric = ['interactions', 'qualified', 'avg_duration', 'unique_epcs'].includes(String(rawFilters.heatmapMetric || ''))
      ? String(rawFilters.heatmapMetric)
      : 'interactions';

    const curW = buildSessionWhere(scopedFilters, range.startIso, range.endIso, 's');
    const prevW = buildSessionWhere(scopedFilters, range.prevStartIso, range.prevEndIso, 's');
    const evW = buildEventWhere(scopedFilters, range.startIso, range.endIso, 'e');

    const rawZoneRows = (await adb.all(`
      SELECT z.id, z.code, z.name, z.zone_type, COALESCE(z.department, '') AS department,
             COUNT(s.id) AS sessions,
             SUM(CASE WHEN s.is_qualified = 1 THEN 1 ELSE 0 END) AS qualified_sessions,
             COALESCE(SUM(s.detection_count), 0) AS detections,
             ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
             COALESCE(SUM(s.duration_sec), 0) AS total_duration_sec,
             COUNT(DISTINCT s.rfid_tag_id) AS active_tags,
             COUNT(DISTINCT t.epc) AS unique_epcs,
             SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold_count,
             SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried_count,
             SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned_count,
             SUM(CASE WHEN s.outcome = 'UNCLASSIFIED' THEN 1 ELSE 0 END) AS unclassified_count
      FROM store_zones z
      LEFT JOIN interaction_sessions s ON s.store_zone_id = z.id AND (${curW.where}${hourClauseSess})
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      WHERE z.deleted_at IS NULL AND z.store_id = ?
      GROUP BY z.id, z.code, z.name, z.zone_type, COALESCE(z.department, '')
      ORDER BY z.code ASC, z.id ASC
    `, [...curW.params, ...hourParams, activeStore.id])).map((r) => ({
      ...r,
      sessions: Number(r.sessions || 0),
      qualified_sessions: Number(r.qualified_sessions || 0),
      detections: Number(r.detections || 0),
      avg_duration_sec: Number(r.avg_duration_sec || 0),
      total_duration_sec: Number(r.total_duration_sec || 0),
      active_tags: Number(r.active_tags || 0),
      unique_epcs: Number(r.unique_epcs || 0),
      sold_count: Number(r.sold_count || 0),
      tried_count: Number(r.tried_count || 0),
      returned_count: Number(r.returned_count || 0),
      unclassified_count: Number(r.unclassified_count || 0),
    }));

    const prevRawRows = (await adb.all(`
      SELECT z.code AS zone_code, COUNT(s.id) AS prev_sessions
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE ${prevW.where}${hourClauseSess}
      GROUP BY z.code
    `, [...prevW.params, ...hourParams])).map((r) => ({ ...r, prev_sessions: Number(r.prev_sessions || 0) }));

    const posBillingAgg = (await adb.get(`
      SELECT
        COUNT(*) AS pos_transactions,
        COUNT(DISTINCT pt.product_id) AS products_scanned,
        COALESCE(SUM(CASE WHEN COALESCE(pt.transaction_status, 'Completed') != 'Returned' AND pt.amount >= 0 THEN pt.quantity ELSE 0 END), 0) AS units_sold,
        ${round2("COALESCE(SUM(CASE WHEN COALESCE(pt.transaction_status, 'Completed') != 'Returned' AND pt.amount >= 0 THEN pt.amount ELSE 0 END), 0)")} AS sales_value_inr,
        SUM(CASE WHEN pt.transaction_status = 'Returned' OR pt.amount < 0 THEN 1 ELSE 0 END) AS returns_count,
        ${round2("COALESCE(SUM(CASE WHEN pt.transaction_status = 'Returned' OR pt.amount < 0 THEN ABS(pt.amount) ELSE 0 END), 0)")} AS returns_value_inr
      FROM pos_transactions pt
      WHERE pt.store_id = ? AND pt.purchased_at >= ? AND pt.purchased_at <= ?
        ${scopedFilters.dataSource === 'live' ? 'AND pt.is_simulated = 0' : scopedFilters.dataSource === 'simulated' ? 'AND pt.is_simulated = 1' : ''}
    `, [activeStore.id, range.startIso, range.endIso])) || {};

    const recentPosTransactions = await adb.all(`
      SELECT pt.transaction_ref, pt.quantity, pt.amount, pt.purchased_at, pt.is_simulated,
             COALESCE(pt.transaction_status, 'Completed') AS transaction_status,
             p.id AS product_id, COALESCE(NULLIF(pt.sku, ''), p.sku) AS sku, p.name AS product_name,
             CASE WHEN lower(COALESCE(NULLIF(p.department, ''), 'women')) IN ('boys','girls','baby','kids') THEN 'kids'
                  WHEN lower(COALESCE(NULLIF(p.department, ''), 'women')) = 'men' THEN 'men'
                  ELSE 'women' END AS main_department
      FROM pos_transactions pt
      LEFT JOIN products p ON p.id = pt.product_id
      WHERE pt.store_id = ? AND pt.purchased_at >= ? AND pt.purchased_at <= ?
      ORDER BY pt.purchased_at DESC, pt.id DESC
      LIMIT 12
    `, [activeStore.id, range.startIso, range.endIso]);

    const posByProdMap = new Map(
      (await adb.all(`
        SELECT pt.product_id,
               COALESCE(SUM(CASE WHEN COALESCE(pt.transaction_status, 'Completed') != 'Returned' AND pt.amount >= 0 THEN pt.quantity ELSE 0 END), 0) AS units,
               ${round2("COALESCE(SUM(CASE WHEN COALESCE(pt.transaction_status, 'Completed') != 'Returned' AND pt.amount >= 0 THEN pt.amount ELSE 0 END), 0)")} AS sales_inr
        FROM pos_transactions pt
        WHERE pt.store_id = ? AND pt.purchased_at >= ? AND pt.purchased_at <= ? AND pt.product_id IS NOT NULL
        GROUP BY pt.product_id
      `, [activeStore.id, range.startIso, range.endIso])).map((r) => [r.product_id, r])
    );

    const billing = {
      posTransactions: Number(posBillingAgg.pos_transactions || 0),
      productsScanned: Number(posBillingAgg.products_scanned || 0),
      unitsSold: Number(posBillingAgg.units_sold || 0),
      salesValueInr: Number(posBillingAgg.sales_value_inr || 0),
      returnsCount: Number(posBillingAgg.returns_count || 0),
      returnsValueInr: Number(posBillingAgg.returns_value_inr || 0),
      checkoutActivity: recentPosTransactions,
      note: 'Calculated strictly from verified/recorded POS transactions (pos_transactions). RFID reads & Mirror interactions are never treated as purchases.',
    };

    // Build Trial Rooms (TR-01..TR-03) and in-room Smart Mirrors (Mirror-01..Mirror-03)
    const trialRoomRows = await adb.all(`
      SELECT id, room_code, name, mirror_code, status, active_epcs_json, is_active, updated_at
      FROM trial_rooms
      WHERE store_id = ? AND is_active = 1
      ORDER BY room_code ASC
    `, [activeStore.id]);

    const smartMirrorsRaw = await adb.all(`
      SELECT
        r.id, r.reader_code AS mirror_code, r.name, r.model, r.status, r.pipeline, r.is_live_hardware,
        r.store_zone_id, r.config_json,
        COALESCE(tr.room_code, 'TR-01') AS "parentTrialRoomCode",
        COALESCE(tr.name, 'Trial Room 01') AS "parentTrialRoomName",
        COUNT(DISTINCT ms.id) AS total_sessions,
        COUNT(DISTINCT ms.rfid_tag_id) AS unique_garments,
        ${round1('COALESCE(AVG(ms.duration_sec), 0)')} AS avg_duration_sec,
        MAX(ms.session_end) AS last_session_at,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code) AS total_events,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('PRODUCT_DETAILS_SHOWN','PRODUCT_INFO_VIEWED')) AS product_details_shown,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('SIZE_SELECTED','SIZE_SELECT','SIZE_CHECK')) AS size_selections,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('COLOUR_SELECTED','COLOUR_SELECT','COLOUR_BROWSE')) AS colour_selections,
        (SELECT COUNT(*) FROM mirror_events me WHERE me.mirror_code = r.reader_code AND me.event_type IN ('SIMILAR_ITEM_VIEWED','RECOMMENDATION_VIEW','SIMILAR_ITEMS','OUTFIT_VIEW')) AS recommendation_interactions
      FROM rfid_readers r
      LEFT JOIN trial_rooms tr ON tr.mirror_code = r.reader_code AND tr.store_id = r.store_id
      LEFT JOIN mirror_sessions ms ON ms.mirror_code = r.reader_code
      WHERE r.deleted_at IS NULL AND r.is_active = 1 AND r.store_id = ?
        AND (r.reader_code ${likeOp} 'Mirror%' OR r.model ${likeOp} '%Smart Mirror%')
      GROUP BY r.id, r.reader_code, r.name, r.model, r.status, r.pipeline, r.is_live_hardware,
               r.store_zone_id, r.config_json, COALESCE(tr.room_code, 'TR-01'), COALESCE(tr.name, 'Trial Room 01')
      ORDER BY r.reader_code ASC
    `, [activeStore.id]);

    const smartMirrors = await Promise.all(smartMirrorsRaw.map(async (m) => {
      const recentMirrorSessions = await adb.all(`
        SELECT ms.id, ms.mirror_session_uid, ms.session_start, ms.session_end, ms.duration_sec,
               ms.tag_epc, ms.sku, ms.department, ms.primary_interaction, ms.mirror_outcome,
               ms.trial_room_id, ms.trial_room_session_id, ms.data_source_label,
               p.id AS product_id, p.name AS product_name, p.selling_price_inr, p.mrp_inr, p.image_url,
               COALESCE(p.color, p.dress_color) AS color, COALESCE(p.size, p.dress_size) AS size
        FROM mirror_sessions ms
        LEFT JOIN products p ON p.id = ms.product_id
        WHERE ms.mirror_code = ?
        ORDER BY ms.session_end DESC, ms.id DESC
        LIMIT 10
      `, [m.mirror_code]);
      const latestSess = recentMirrorSessions[0] || null;
      const recentEvents = await adb.all(`
        SELECT me.mirror_event_uid, me.event_type, me.event_result, me.event_timestamp,
               me.tag_epc, me.sku, p.name AS product_name
        FROM mirror_events me
        LEFT JOIN products p ON p.id = me.product_id
        WHERE me.mirror_code = ?
        ORDER BY me.event_timestamp DESC, me.id DESC
        LIMIT 10
      `, [m.mirror_code]);
      return {
        ...m,
        total_sessions: Number(m.total_sessions || 0),
        unique_garments: Number(m.unique_garments || 0),
        avg_duration_sec: Number(m.avg_duration_sec || 0),
        total_events: Number(m.total_events || 0),
        product_details_shown: Number(m.product_details_shown || 0),
        size_selections: Number(m.size_selections || 0),
        colour_selections: Number(m.colour_selections || 0),
        recommendation_interactions: Number(m.recommendation_interactions || 0),
        latestDetectedProduct: latestSess
          ? {
            productId: latestSess.product_id,
            name: latestSess.product_name,
            sku: latestSess.sku,
            epc: latestSess.tag_epc,
            color: latestSess.color,
            size: latestSess.size,
            sellingPriceInr: latestSess.selling_price_inr,
            mrpInr: latestSess.mrp_inr,
            imageUrl: latestSess.image_url,
          }
          : null,
        recentSessions: recentMirrorSessions,
        recentEvents,
      };
    }));
    const mirrorByCode = new Map(smartMirrors.map((m) => [m.mirror_code, m]));

    const trialRooms = await Promise.all(trialRoomRows.map(async (room) => {
      const sessStats = (await adb.get(`
        SELECT COUNT(*) AS total_sessions,
               ${round1('COALESCE(AVG(duration_sec), 0)')} AS avg_duration_sec,
               COALESCE(SUM(garments_entering), 0) AS total_garments_entering,
               COALESCE(SUM(garments_leaving), 0) AS total_garments_leaving
        FROM trial_room_sessions
        WHERE trial_room_id = ?
      `, [room.id])) || {};
      const recentSessions = await adb.all(`
        SELECT trs.id, trs.trial_session_uid, trs.tag_epc, trs.sku, trs.department,
               trs.session_start, trs.session_end, trs.duration_sec,
               trs.garments_entering, trs.garments_leaving, trs.status, trs.data_source_label,
               p.id AS product_id, p.name AS product_name,
               COALESCE(p.color, p.dress_color) AS color, COALESCE(p.size, p.dress_size) AS size
        FROM trial_room_sessions trs
        LEFT JOIN products p ON p.id = trs.product_id
        WHERE trs.trial_room_id = ?
        ORDER BY trs.session_end DESC, trs.id DESC
        LIMIT 10
      `, [room.id]);
      const activeEpcs = (() => {
        try { return JSON.parse(room.active_epcs_json || '[]'); } catch { return []; }
      })();
      const latestSess = recentSessions[0] || null;
      const connectedMirror = mirrorByCode.get(room.mirror_code) || null;
      return {
        id: room.id,
        room_code: room.room_code,
        name: room.name,
        mirror_code: room.mirror_code,
        status: room.status,
        activeEpcs,
        totalSessions: Number(sessStats.total_sessions || 0),
        avgDurationSec: Number(sessStats.avg_duration_sec || 0),
        currentDurationSec: room.status === 'Occupied' ? Number(latestSess?.duration_sec || 0) : 0,
        garmentsDetected: Number(sessStats.total_garments_entering || 0),
        garmentsLeaving: Number(sessStats.total_garments_leaving || 0),
        recentSessions,
        connectedMirror,
      };
    }));

    // Helper: aggregate attribute stats for each of the 5 simplified areas
    const AREA_SPECS = [
      { code: 'MEN', name: "Men's Wear", kind: 'department', department: 'men', rawCodes: ['Z01'], deptSql: "p.department = 'men'" },
      { code: 'WOMEN', name: "Women's Wear", kind: 'department', department: 'women', rawCodes: ['Z02'], deptSql: "p.department = 'women'" },
      { code: 'KIDS', name: "Kids' Wear", kind: 'department', department: 'kids', rawCodes: ['Z07', 'Z08', 'Z09'], deptSql: "p.department IN ('boys','girls','baby','kids')" },
      { code: 'TRIAL', name: 'Trial Room', kind: 'trial_room', department: 'trial', rawCodes: ['Z03', 'Z04', 'Z10'], deptSql: null },
      { code: 'BILLING', name: 'Billing / Checkout', kind: 'billing', department: 'billing', rawCodes: ['Z06'], deptSql: null },
    ];

    const areaAggregates = await Promise.all(AREA_SPECS.map(async (spec) => {
      const matchingRaw = rawZoneRows.filter((z) => spec.rawCodes.includes(String(z.code).toUpperCase()));
      const prevSessions = prevRawRows
        .filter((r) => spec.rawCodes.includes(String(r.zone_code).toUpperCase()))
        .reduce((acc, r) => acc + Number(r.prev_sessions || 0), 0);
      const sessions = matchingRaw.reduce((acc, r) => acc + Number(r.sessions || 0), 0);
      const qualifiedSessions = matchingRaw.reduce((acc, r) => acc + Number(r.qualified_sessions || 0), 0);
      const detections = matchingRaw.reduce((acc, r) => acc + Number(r.detections || 0), 0);
      const totalDur = matchingRaw.reduce((acc, r) => acc + Number(r.total_duration_sec || 0), 0);
      const avgDurationSec = sessions > 0 ? Number((totalDur / sessions).toFixed(1)) : 0;
      const activeTags = matchingRaw.reduce((acc, r) => acc + Number(r.active_tags || 0), 0);
      const uniqueEpcs = matchingRaw.reduce((acc, r) => acc + Number(r.unique_epcs || 0), 0);
      const soldCount = matchingRaw.reduce((acc, r) => acc + Number(r.sold_count || 0), 0);
      const triedCount = matchingRaw.reduce((acc, r) => acc + Number(r.tried_count || 0), 0);
      const returnedCount = matchingRaw.reduce((acc, r) => acc + Number(r.returned_count || 0), 0);

      const zoneFilterSql = `z.code IN (${spec.rawCodes.map(() => '?').join(',')})`;
      const topProducts = (await adb.all(`
        SELECT p.id, p.sku, p.name, COALESCE(p.color, p.dress_color) AS color, COALESCE(p.size, p.dress_size) AS size,
               p.department AS demographic, c.name AS category_name, p.selling_price_inr,
               COUNT(s.id) AS sessions,
               ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
               SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried_sessions
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        JOIN products p ON p.id = s.product_id
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${zoneFilterSql} AND (${curW.where}${hourClauseSess})
        GROUP BY p.id, p.sku, p.name, COALESCE(p.color, p.dress_color), COALESCE(p.size, p.dress_size),
                 p.department, c.name, p.selling_price_inr
        ORDER BY sessions DESC, avg_duration_sec DESC, p.name ASC, p.id ASC
        LIMIT 6
      `, [...spec.rawCodes, ...curW.params, ...hourParams])).map((pr) => {
        const pos = posByProdMap.get(pr.id);
        return {
          ...pr,
          sessions: Number(pr.sessions || 0),
          avg_duration_sec: Number(pr.avg_duration_sec || 0),
          tried_sessions: Number(pr.tried_sessions || 0),
          pos_units_sold: Number(pos?.units || 0),
          pos_sales_inr: Number(pos?.sales_inr || 0),
        };
      });

      const popularColors = (await adb.all(`
        SELECT COALESCE(p.color, p.dress_color) AS label, COUNT(s.id) AS sessions
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        JOIN products p ON p.id = s.product_id
        WHERE ${zoneFilterSql} AND (${curW.where}${hourClauseSess}) AND COALESCE(p.color, p.dress_color) IS NOT NULL
        GROUP BY COALESCE(p.color, p.dress_color) ORDER BY sessions DESC LIMIT 5
      `, [...spec.rawCodes, ...curW.params, ...hourParams])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

      const popularSizes = (await adb.all(`
        SELECT COALESCE(p.size, p.dress_size) AS label, COUNT(s.id) AS sessions
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        JOIN products p ON p.id = s.product_id
        WHERE ${zoneFilterSql} AND (${curW.where}${hourClauseSess}) AND COALESCE(p.size, p.dress_size) IS NOT NULL
        GROUP BY COALESCE(p.size, p.dress_size) ORDER BY sessions DESC LIMIT 5
      `, [...spec.rawCodes, ...curW.params, ...hourParams])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

      const categoryPerformance = (await adb.all(`
        SELECT c.name AS label, COUNT(s.id) AS sessions, ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        JOIN products p ON p.id = s.product_id
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${zoneFilterSql} AND (${curW.where}${hourClauseSess})
        GROUP BY c.id, c.name ORDER BY sessions DESC LIMIT 5
      `, [...spec.rawCodes, ...curW.params, ...hourParams])).map((r) => ({
        ...r,
        sessions: Number(r.sessions || 0),
        avg_duration_sec: Number(r.avg_duration_sec || 0),
      }));

      const repeatStats = await adb.get(`
        SELECT COUNT(*) AS multi_epcs
        FROM (
          SELECT s.rfid_tag_id FROM interaction_sessions s
          JOIN store_zones z ON z.id = s.store_zone_id
          WHERE ${zoneFilterSql} AND (${curW.where}${hourClauseSess}) AND s.rfid_tag_id IS NOT NULL
          GROUP BY s.rfid_tag_id HAVING COUNT(*) > 1
        ) sub
      `, [...spec.rawCodes, ...curW.params, ...hourParams]);
      const repeatRatePct = activeTags > 0
        ? Number(((Number(repeatStats?.multi_epcs || 0) / Math.max(1, activeTags)) * 100).toFixed(1))
        : 0;

      const demographicBreakdowns = spec.code === 'KIDS'
        ? {
          boys: rawZoneRows.find((r) => r.code === 'Z07')?.sessions || 0,
          girls: rawZoneRows.find((r) => r.code === 'Z08')?.sessions || 0,
          baby: rawZoneRows.find((r) => r.code === 'Z09')?.sessions || 0,
        }
        : undefined;

      const readersInArea = await adb.all(`
        SELECT DISTINCT r.id, r.reader_code, r.name, r.status, r.pipeline, r.is_live_hardware
        FROM rfid_readers r
        LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
        JOIN store_zones rz ON rz.id = COALESCE(rza.store_zone_id, r.store_zone_id)
        WHERE rz.code IN (${spec.rawCodes.map(() => '?').join(',')})
          AND r.deleted_at IS NULL AND r.is_active = 1
          AND r.reader_code NOT ${likeOp} 'Mirror%'
        ORDER BY r.reader_code ASC
      `, spec.rawCodes);

      return {
        id: spec.code,
        code: spec.code,
        name: spec.name,
        kind: spec.kind,
        department: spec.department,
        mappedRawZones: spec.rawCodes,
        sessions,
        qualified_sessions: qualifiedSessions,
        detections,
        avg_duration_sec: avgDurationSec,
        avg_dwell_sec: avgDurationSec,
        active_tags: activeTags,
        unique_epcs: uniqueEpcs,
        sold_count: soldCount,
        tried_count: triedCount,
        returned_count: returnedCount,
        prev_sessions: prevSessions,
        growthPct: calcGrowthPct(sessions, prevSessions),
        repeatRatePct,
        posUnitsSold: spec.code === 'BILLING' ? billing.unitsSold : topProducts.reduce((s, tp) => s + tp.pos_units_sold, 0),
        readers: readersInArea,
        topProducts,
        popularColors,
        popularSizes,
        categoryPerformance,
        ...(demographicBreakdowns ? { demographicBreakdowns } : {}),
        ...(spec.code === 'TRIAL' ? { trialRooms, smartMirrors } : {}),
        ...(spec.code === 'BILLING' ? { billing } : {}),
      };
    }));

    const totalSessions = areaAggregates.reduce((acc, z) => acc + Number(z.sessions || 0), 0);
    const metricVal = (z) => {
      if (heatmapMetric === 'qualified') return Number(z.qualified_sessions || 0);
      if (heatmapMetric === 'avg_duration') return Number(z.avg_duration_sec || 0);
      if (heatmapMetric === 'unique_epcs') return Number(z.unique_epcs || 0);
      return Number(z.sessions || 0);
    };
    const maxHeatVal = Math.max(1, ...areaAggregates.map(metricVal));
    const areas = areaAggregates.map((z) => {
      const heatScore = metricVal(z);
      return {
        ...z,
        engagementSharePct: totalSessions > 0 ? Number(((z.sessions / totalSessions) * 100).toFixed(1)) : 0,
        intensityRatio: Number((heatScore / maxHeatVal).toFixed(2)),
        heatmapValue: heatScore,
      };
    });

    // Strictly 3 department sessions: Men's Wear, Women's Wear, Kids' Wear
    const departmentSessions = await Promise.all(areas
      .filter((a) => ['MEN', 'WOMEN', 'KIDS'].includes(a.code))
      .map(async (a) => ({
        department: a.department,
        areaCode: a.code,
        label: a.name,
        sessions: a.sessions,
        qualifiedSessions: a.qualified_sessions,
        detections: a.detections,
        avgDurationSec: a.avg_duration_sec,
        uniqueProducts: a.topProducts.length,
        garmentsTakenToTrial: trialRoomRows.length > 0
          ? Number((await adb.get(`SELECT COUNT(*) AS c FROM trial_room_sessions WHERE department = ?`, [a.department]))?.c || 0)
          : a.tried_count,
        popularProducts: a.topProducts,
        popularColors: a.popularColors,
        popularSizes: a.popularSizes,
        ...(a.demographicBreakdowns ? { demographicBreakdowns: a.demographicBreakdowns } : {}),
      })));

    // Readers visible on 5-area floor (exclude Stockroom Z11-only ZXO-03 from floor pins, preserve hardware status)
    const readerWhere = ['r.deleted_at IS NULL', 'r.is_active = 1', '(r.store_id = ? OR rz_z.store_id = ?)'];
    const readerParams = [activeStore.id, activeStore.id];
    if (scopedFilters.dataSource === 'live') readerWhere.push("r.pipeline = 'physical'");
    else if (scopedFilters.dataSource === 'simulated') readerWhere.push("r.pipeline = 'synthetic'");

    const readersRaw = await adb.all(`
      SELECT r.id, r.reader_code, r.name, r.model, r.status, r.pipeline, r.is_live_hardware,
             r.store_zone_id, r.last_heartbeat_at, r.last_event_at, r.total_events, r.config_json,
             pz.code AS primary_zone_code, pz.name AS primary_zone_name,
             ${groupConcatDistinct('rz_z.code')} AS assigned_zone_codes,
             ${groupConcatDistinct('rz_z.name')} AS assigned_zone_names,
             (SELECT COUNT(*) FROM rfid_events ev WHERE ev.rfid_reader_id = r.id AND ev.status = 'processed') AS processed_reads,
             (SELECT COUNT(*) FROM rfid_events ev WHERE ev.rfid_reader_id = r.id AND (ev.status = 'duplicate' OR ev.raw_event_type = 'TAG_REPEATED')) AS repeated_reads,
             (SELECT ${round1('AVG(ev.rssi)')} FROM rfid_events ev WHERE ev.rfid_reader_id = r.id AND ev.rssi IS NOT NULL) AS avg_rssi
      FROM rfid_readers r
      LEFT JOIN store_zones pz ON pz.id = r.store_zone_id
      LEFT JOIN reader_zone_assignments rza ON rza.reader_id = r.id AND rza.is_active = 1
      LEFT JOIN store_zones rz_z ON rz_z.id = COALESCE(rza.store_zone_id, r.store_zone_id)
      WHERE ${readerWhere.join(' AND ')}
        AND r.reader_code NOT ${likeOp} 'Mirror%'
        AND r.reader_code != 'ZXO-03'
      GROUP BY r.id, r.reader_code, r.name, r.model, r.status, r.pipeline, r.is_live_hardware,
               r.store_zone_id, r.last_heartbeat_at, r.last_event_at, r.total_events, r.config_json,
               pz.code, pz.name
      ORDER BY r.reader_code ASC
    `, readerParams);

    const readers = await Promise.all(readersRaw.map(async (r) => {
      const mappedArea = mapRawZoneCodeToAreaCode(r.primary_zone_code) || 'WOMEN';
      const recentReaderEvents = await adb.all(`
        SELECT ev.event_uid, ev.tag_epc, ev.event_timestamp, ev.rssi, ev.status, ev.is_simulated,
               z.code AS zone_code, z.name AS zone_name, p.name AS product_name, p.sku
        FROM rfid_events ev
        LEFT JOIN store_zones z ON z.id = ev.store_zone_id
        LEFT JOIN products p ON p.id = ev.product_id
        WHERE ev.rfid_reader_id = ?
        ORDER BY ev.event_timestamp DESC, ev.id DESC
        LIMIT 8
      `, [r.id]);
      return {
        ...r,
        processed_reads: Number(r.processed_reads || 0),
        repeated_reads: Number(r.repeated_reads || 0),
        avg_rssi: r.avg_rssi !== null ? Number(r.avg_rssi) : null,
        areaCode: mappedArea,
        coverageNote: 'Illustrative logical zone coverage (simulated) — not verified RF hardware propagation.',
        recentEvents: recentReaderEvents,
      };
    }));

    const garmentNodes = (await adb.all(`
      SELECT s.id AS session_id, s.session_code, s.product_id, s.duration_sec, s.detection_count,
             s.classification, s.outcome, s.pipeline, s.last_detected_at, s.is_simulated,
             p.sku, p.name, p.unit_price, p.selling_price_inr, p.mrp_inr, p.fabric,
             c.name AS category_name,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS demographic,
             CASE WHEN COALESCE(NULLIF(p.department, ''), c.department, 'women') IN ('boys','girls','baby','kids') THEN 'kids'
                  WHEN COALESCE(NULLIF(p.department, ''), c.department, 'women') = 'men' THEN 'men'
                  ELSE 'women' END AS department,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             t.epc,
             z.id AS zone_id, z.code AS raw_zone_code, z.name AS raw_zone_name,
             pz.code AS previous_zone_code,
             (SELECT ev.reader_code FROM rfid_events ev WHERE ev.rfid_tag_id = s.rfid_tag_id ORDER BY ev.event_timestamp DESC, ev.id DESC LIMIT 1) AS last_reader_code,
             (SELECT ev.rssi FROM rfid_events ev WHERE ev.rfid_tag_id = s.rfid_tag_id ORDER BY ev.event_timestamp DESC, ev.id DESC LIMIT 1) AS last_rssi
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN rfid_tags t ON t.id = s.rfid_tag_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      LEFT JOIN store_zones pz ON pz.id = s.previous_zone_id
      WHERE ${curW.where}${hourClauseSess}
      ORDER BY s.last_detected_at DESC
      LIMIT 75
    `, [...curW.params, ...hourParams])).map((g) => {
      const areaCode = mapRawZoneCodeToAreaCode(g.raw_zone_code, g.demographic);
      if (!areaCode) return null;
      return {
        ...g,
        zone_code: areaCode,
        zone_name: areas.find((a) => a.code === areaCode)?.name || g.raw_zone_name,
      };
    }).filter(Boolean).slice(0, 50);

    const availableReplayDates = (await adb.all(`
      SELECT substr(event_timestamp, 1, 10) AS date, COUNT(*) AS events
      FROM rfid_events
      WHERE store_id = ? AND status = 'processed'
      GROUP BY substr(event_timestamp, 1, 10)
      ORDER BY date DESC
      LIMIT 35
    `, [activeStore.id])).map((r) => ({ ...r, events: Number(r.events || 0) }));

    const movementArcs = (await adb.all(`
      SELECT pz.code AS from_raw_code, z.code AS to_raw_code, COUNT(*) AS transition_count
      FROM interaction_sessions s
      JOIN store_zones pz ON pz.id = s.previous_zone_id
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE ${curW.where} AND s.previous_zone_id IS NOT NULL AND pz.code != z.code
      GROUP BY pz.code, z.code
      ORDER BY transition_count DESC
      LIMIT 20
    `, curW.params)).map((arc) => {
      const fromCode = mapRawZoneCodeToAreaCode(arc.from_raw_code);
      const toCode = mapRawZoneCodeToAreaCode(arc.to_raw_code);
      if (!fromCode || !toCode || fromCode === toCode) return null;
      return {
        from_code: fromCode,
        from_zone: areas.find((a) => a.code === fromCode)?.name || fromCode,
        to_code: toCode,
        to_zone: areas.find((a) => a.code === toCode)?.name || toCode,
        transition_count: Number(arc.transition_count || 0),
      };
    }).filter(Boolean);

    const recentEvents = (await adb.all(`
      SELECT e.id, e.event_uid, e.event_timestamp, e.tag_epc, e.rssi, e.status, e.pipeline, e.is_simulated,
             z.code AS raw_zone_code, z.name AS zone_name,
             r.reader_code,
             p.name AS product_name, p.sku
      FROM rfid_events e
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
      LEFT JOIN products p ON p.id = e.product_id
      WHERE ${evW.where}
      ORDER BY e.event_timestamp DESC
      LIMIT 25
    `, evW.params)).map((ev) => ({
      ...ev,
      zone_code: mapRawZoneCodeToAreaCode(ev.raw_zone_code) || 'WOMEN',
    }));

    const sigLossOpen = Number((await adb.get(`
      SELECT COUNT(*) AS cnt
      FROM signal_loss_events
      WHERE store_id = ? AND status IN ('inferred', 'confirmed')
        ${scopedFilters.dataSource === 'live' ? "AND pipeline = 'physical'" : scopedFilters.dataSource === 'simulated' ? "AND pipeline = 'synthetic'" : ''}
    `, [activeStore.id]))?.cnt || 0);

    const taggedCount = Number((await adb.get(`
      SELECT COUNT(DISTINCT p.id) AS cnt
      FROM products p
      WHERE p.store_id = ? AND p.deleted_at IS NULL AND p.is_active = 1
    `, [activeStore.id]))?.cnt || 0);

    const latestSimRun = (await adb.get(`
      SELECT id, run_code, status, scenario, events_processed, progress_pct, is_baseline
      FROM simulation_runs
      ORDER BY id DESC
      LIMIT 1
    `)) || null;

    const summary = {
      taggedGarments: taggedCount,
      qualifiedSessions: totalSessions,
      activeReaders: readers.filter((r) => r.status === 'online' || r.status === 'simulated').length,
      totalReaders: readers.length,
      soldCount: billing.unitsSold,
      triedCount: trialRooms.reduce((acc, tr) => acc + Number(tr.totalSessions || 0), 0),
      returnedCount: billing.returnsCount,
      posTransactions: billing.posTransactions,
      posSalesInr: billing.salesValueInr,
      signalLossOpenCount: sigLossOpen,
      inferredTransitions: movementArcs.reduce((acc, a) => acc + Number(a.transition_count || 0), 0),
    };

    return {
      range,
      timezone,
      store: activeStore,
      stores: allStores,
      summary: {
        ...summary,
        heatmapMetric,
        hourFrom,
        hourTo,
      },
      areas,
      zones: areas,
      departmentSessions,
      trialRooms,
      smartMirrors,
      billing,
      readers,
      garmentNodes,
      movementArcs,
      recentEvents,
      availableReplayDates,
      simulationRun: latestSimRun,
      mappingPolicy: {
        version: '5-area-simplified-v1',
        preservedHistoricalRows: true,
        functionalAreas: ['MEN', 'WOMEN', 'KIDS', 'TRIAL', 'BILLING'],
        rules: [
          "Z01 (+ Men's items in Z05) -> MEN (Men's Wear)",
          "Z02 (+ Women's items in Z05) -> WOMEN (Women's Wear)",
          "Z07 Boys + Z08 Girls + Z09 Baby (+ Kids' items in Z05) -> KIDS (Kids' Wear; demographics preserved internally)",
          'Z03 + Z04 + Z10 + TR-01..TR-03 + Mirror-01..Mirror-03 -> TRIAL (Smart Mirrors positioned inside Trial Rooms)',
          'Z06 + pos_transactions -> BILLING (Billing / Checkout)',
          'Z11 (Stockroom) omitted from 3D floor view and selectors while historical DB rows remain intact.',
        ],
      },
    };
  }

  async function updateTrialRoomStatus(roomCode, { status, activeEpcs = null } = {}) {
    const allowed = ['Available', 'Occupied', 'Cleaning / Reset', 'Offline'];
    if (!allowed.includes(status)) return null;
    const room = await adb.get(`SELECT * FROM trial_rooms WHERE room_code = ?`, [roomCode]);
    if (!room) return null;
    const epcsJson = Array.isArray(activeEpcs) ? JSON.stringify(activeEpcs) : room.active_epcs_json;
    const nowUtcExpr =
      adb.dialect === 'postgres'
        ? `to_char(timezone('UTC', NOW()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
        : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
    await adb.run(`
      UPDATE trial_rooms
      SET status = ?, active_epcs_json = ?, updated_at = ${nowUtcExpr}
      WHERE id = ?
    `, [status, epcsJson, room.id]);
    return adb.get(`SELECT * FROM trial_rooms WHERE id = ?`, [room.id]);
  }

  async function recordTwinMirrorInteraction({ mirrorCode, action = 'SIZE_SELECTED', value = '' } = {}) {
    const mirror = await adb.get(`SELECT id, reader_code, store_id, store_zone_id FROM rfid_readers WHERE reader_code = ? AND deleted_at IS NULL LIMIT 1`, [mirrorCode]);
    if (!mirror) return null;
    const latestSess = await adb.get(`
      SELECT id, mirror_session_uid, rfid_tag_id, tag_epc, product_id, sku, trial_room_id, trial_room_session_id
      FROM mirror_sessions
      WHERE mirror_code = ?
      ORDER BY session_end DESC, id DESC LIMIT 1
    `, [mirrorCode]);
    if (!latestSess) return { ok: false, message: 'No parent mirror session available.' };

    const evtUid = `ME-TWIN-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
    const nowIso = new Date().toISOString();
    await adb.run(`
      INSERT INTO mirror_events (
        mirror_event_uid, mirror_session_id, mirror_session_uid, event_timestamp,
        mirror_reader_id, mirror_code, rfid_tag_id, tag_epc, product_id, sku,
        event_type, event_result, store_id, is_simulated, data_source, data_source_label
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'simulated', 'SIMULATED')
    `, [
      evtUid,
      latestSess.id,
      latestSess.mirror_session_uid,
      nowIso,
      mirror.id,
      mirror.reader_code,
      latestSess.rfid_tag_id,
      latestSess.tag_epc,
      latestSess.product_id,
      latestSess.sku,
      String(action || 'SIZE_SELECTED'),
      String(value || ''),
      mirror.store_id
    ]);
    return { ok: true, mirrorEventUid: evtUid, mirrorSessionUid: latestSess.mirror_session_uid, trialRoomSessionId: latestSess.trial_room_session_id };
  }

  async function getDigitalTwinJourneys(rawFilters = {}, authUser = null) {
    const baseFilters = applyUserStoreScope(rawFilters, authUser);
    const activeStore = await adb.get(`SELECT id, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`);
    if (!activeStore) return { date: null, availableDates: [], journeys: [] };

    const availableDates = (await adb.all(`
      SELECT substr(event_timestamp, 1, 10) AS date, COUNT(*) AS events
      FROM rfid_events
      WHERE store_id = ? AND status = 'processed'
      GROUP BY substr(event_timestamp, 1, 10)
      ORDER BY date DESC
      LIMIT 35
    `, [activeStore.id])).map((r) => ({ ...r, events: Number(r.events || 0) }));

    const targetDate = String(rawFilters.date || '').trim() || availableDates[0]?.date || new Date().toISOString().slice(0, 10);
    const deptFilterRaw = String(baseFilters.department || '').trim().toLowerCase();
    const deptSqlFilter =
      deptFilterRaw === 'kids'
        ? "AND p.department IN ('boys','girls','baby','kids')"
        : deptFilterRaw
          ? 'AND p.department = ?'
          : '';
    const deptSqlParams = deptFilterRaw && deptFilterRaw !== 'kids' ? [deptFilterRaw] : [];
    const dayStart = `${targetDate}T00:00:00.000Z`;
    const dayEnd = `${targetDate}T23:59:59.999Z`;

    // Fetch chronological RFID events on targetDate grouped by EPC to reconstruct actual recorded journeys
    const dayEvents = await adb.all(`
      SELECT e.id, e.tag_epc, e.event_timestamp, e.reader_code, e.rssi, e.event_type,
             e.is_simulated, e.data_source_label,
             z.code AS zone_code, z.name AS zone_name,
             p.id AS product_id, p.sku, p.name AS product_name,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             c.name AS category_name,
             COALESCE(p.color, p.dress_color) AS color,
             COALESCE(p.size, p.dress_size) AS size
      FROM rfid_events e
      JOIN products p ON p.id = e.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE e.store_id = ?
        AND e.status = 'processed'
        AND e.event_timestamp >= ? AND e.event_timestamp <= ?
        AND p.deleted_at IS NULL
        ${deptSqlFilter}
      ORDER BY e.tag_epc ASC, e.event_timestamp ASC, e.id ASC
    `, [activeStore.id, dayStart, dayEnd, ...deptSqlParams]);

    const mirrorDaySessions = await adb.all(`
      SELECT ms.tag_epc, ms.mirror_code, ms.session_start, ms.duration_sec, ms.primary_interaction, ms.mirror_outcome
      FROM mirror_sessions ms
      WHERE ms.store_id = ? AND ms.session_start >= ? AND ms.session_start <= ?
    `, [activeStore.id, dayStart, dayEnd]);
    const mirrorByEpc = new Map();
    for (const ms of mirrorDaySessions) {
      if (!mirrorByEpc.has(ms.tag_epc)) mirrorByEpc.set(ms.tag_epc, []);
      mirrorByEpc.get(ms.tag_epc).push(ms);
    }

    const posDayRows = await adb.all(`
      SELECT pt.product_id, pt.purchased_at, pt.amount, pt.transaction_ref, pt.is_simulated
      FROM pos_transactions pt
      WHERE pt.store_id = ? AND pt.purchased_at >= ? AND pt.purchased_at <= ? AND pt.product_id IS NOT NULL
    `, [activeStore.id, dayStart, dayEnd]);
    const posByProd = new Map();
    for (const pr of posDayRows) {
      if (!posByProd.has(pr.product_id)) posByProd.set(pr.product_id, pr);
    }

    const byEpc = new Map();
    for (const ev of dayEvents) {
      if (!ev.zone_code) continue;
      if (!byEpc.has(ev.tag_epc)) byEpc.set(ev.tag_epc, []);
      byEpc.get(ev.tag_epc).push(ev);
    }

    const journeys = [];
    for (const [epc, evList] of byEpc.entries()) {
      const steps = [];
      for (const ev of evList) {
        const mappedCode = mapRawZoneCodeToAreaCode(ev.zone_code, ev.department);
        if (!mappedCode) continue;
        const AREA_NAMES = { MEN: "Men's Wear", WOMEN: "Women's Wear", KIDS: "Kids' Wear", TRIAL: 'Trial Room', BILLING: 'Billing / Checkout' };
        const last = steps[steps.length - 1];
        if (!last || last.zoneCode !== mappedCode) {
          steps.push({
            seq: steps.length + 1,
            zoneCode: mappedCode,
            zoneName: AREA_NAMES[mappedCode] || mappedCode,
            timestamp: ev.event_timestamp,
            readerCode: ev.reader_code || 'ZXO-01',
            rssi: ev.rssi ?? -56,
            eventType: ev.event_type || 'detection',
            isSimulated: Boolean(ev.is_simulated),
            dataSourceLabel: ev.data_source_label || (ev.is_simulated ? 'SIMULATED' : 'LIVE'),
          });
        }
      }
      if (steps.length < 1) continue;
      const head = evList[0];
      const mList = mirrorByEpc.get(epc) || [];
      const posHit = posByProd.get(head.product_id) || null;
      const startMs = Date.parse(evList[0].event_timestamp) || 0;
      const endMs = Date.parse(evList[evList.length - 1].event_timestamp) || startMs;
      const durationSec = Math.max(15, Math.round((endMs - startMs) / 1000));

      journeys.push({
        journeyId: `JRN-${targetDate}-${epc.slice(-6)}`,
        epc,
        productId: head.product_id,
        sku: head.sku,
        productName: head.product_name,
        department: head.department,
        categoryName: head.category_name,
        color: head.color,
        size: head.size,
        durationSec,
        eventCount: evList.length,
        distinctZonesCount: new Set(steps.map((s) => s.zoneCode)).size,
        hasMirrorInteraction: mList.length > 0,
        mirrorInteractions: mList,
        hasPosCheckout: Boolean(posHit),
        posTransaction: posHit,
        isSimulated: Boolean(head.is_simulated),
        steps,
      });
    }

    // Prioritize rich multi-zone & Smart Mirror / POS journeys first, limited cleanly to 25
    journeys.sort((a, b) => (
      (b.distinctZonesCount - a.distinctZonesCount) ||
      (Number(b.hasMirrorInteraction) - Number(a.hasMirrorInteraction)) ||
      (b.eventCount - a.eventCount)
    ));

    return {
      date: targetDate,
      availableDates,
      totalJourneys: journeys.length,
      journeys: journeys.slice(0, Math.min(40, Math.max(5, Number(rawFilters.limit || 25)))),
    };
  }

  async function getDigitalTwinGarmentDetail(idOrEpc, _authUser = null) {
    const raw = String(idOrEpc || '').trim();
    if (!raw) return null;

    const tagRow = await adb.get(`
      SELECT t.id AS tag_id, t.epc, t.product_id, t.variant_id
      FROM rfid_tags t
      WHERE t.epc = ? OR CAST(t.product_id AS TEXT) = ?
      ORDER BY t.id ASC LIMIT 1
    `, [raw, raw]);

    const productId = tagRow?.product_id || (Number.isInteger(Number(raw)) ? Number(raw) : null);
    const product = productId
      ? await adb.get(`
          SELECT p.id, p.sku, p.name, p.unit_price, p.selling_price_inr, p.mrp_inr,
                 COALESCE(p.fabric, p.material) AS fabric, p.pattern, p.stock_status, p.image_url,
                 COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
                 c.name AS category_name, p.subcategory,
                 COALESCE(p.color, p.dress_color) AS color,
                 COALESCE(p.size, p.dress_size) AS size
          FROM products p
          LEFT JOIN product_categories c ON c.id = p.category_id
          WHERE p.id = ? AND p.deleted_at IS NULL
        `, [productId])
      : await adb.get(`
          SELECT p.id, p.sku, p.name, p.unit_price, p.selling_price_inr, p.mrp_inr,
                 COALESCE(p.fabric, p.material) AS fabric, p.pattern, p.stock_status, p.image_url,
                 COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
                 c.name AS category_name, p.subcategory,
                 COALESCE(p.color, p.dress_color) AS color,
                 COALESCE(p.size, p.dress_size) AS size
          FROM products p
          LEFT JOIN product_categories c ON c.id = p.category_id
          WHERE p.sku = ? AND p.deleted_at IS NULL
        `, [raw]);

    if (!product) return null;

    const epcs = (await adb.all(`SELECT epc FROM rfid_tags WHERE product_id = ? AND status != 'retired' ORDER BY id ASC`, [product.id])).map((r) => r.epc);
    const activeEpc = tagRow?.epc || epcs[0] || null;

    const chronologicalEvents = await adb.all(`
      SELECT e.id, e.event_uid, e.tag_epc, e.event_timestamp, e.reader_code, e.rssi, e.event_type, e.status,
             e.is_simulated, z.code AS zone_code, z.name AS zone_name
      FROM rfid_events e
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE (e.product_id = ? ${tagRow?.tag_id ? 'OR e.rfid_tag_id = ?' : ''}) AND e.status = 'processed'
      ORDER BY e.event_timestamp ASC, e.id ASC
      LIMIT 60
    `, tagRow?.tag_id ? [product.id, tagRow.tag_id] : [product.id]);

    const AREA_NAMES = { MEN: "Men's Wear", WOMEN: "Women's Wear", KIDS: "Kids' Wear", TRIAL: 'Trial Room', BILLING: 'Billing / Checkout' };
    const movementTrail = [];
    for (const ev of chronologicalEvents) {
      const mappedCode = mapRawZoneCodeToAreaCode(ev.zone_code, product.department);
      if (!mappedCode) continue;
      const last = movementTrail[movementTrail.length - 1];
      if (!last || last.zoneCode !== mappedCode) {
        movementTrail.push({
          seq: movementTrail.length + 1,
          zoneCode: mappedCode,
          zoneName: AREA_NAMES[mappedCode] || mappedCode,
          timestamp: ev.event_timestamp,
          readerCode: ev.reader_code || 'ZXO-01',
          rssi: ev.rssi ?? -56,
          isSimulated: Boolean(ev.is_simulated),
        });
      }
    }

    const latestEvent = chronologicalEvents[chronologicalEvents.length - 1] || null;

    const mirrorSessions = await adb.all(`
      SELECT mirror_session_uid, mirror_code, session_start, session_end, duration_sec,
             primary_interaction, mirror_outcome, data_source_label
      FROM mirror_sessions
      WHERE product_id = ?
      ORDER BY session_end DESC
      LIMIT 8
    `, [product.id]);

    const posTransactions = await adb.all(`
      SELECT transaction_ref, quantity, amount, purchased_at, is_simulated, payment_method
      FROM pos_transactions
      WHERE product_id = ?
      ORDER BY purchased_at DESC
      LIMIT 8
    `, [product.id]);

    return {
      product: {
        ...product,
        epc: activeEpc,
        allEpcs: epcs,
        lastZoneCode: latestEvent?.zone_code || null,
        lastZoneName: latestEvent?.zone_name || null,
        lastReaderCode: latestEvent?.reader_code || null,
        lastDetectedAt: latestEvent?.event_timestamp || null,
        lastRssi: latestEvent?.rssi ?? null,
      },
      chronologicalEvents: chronologicalEvents.slice().reverse(),
      movementTrail,
      mirrorSessions,
      posTransactions,
    };
  }

  return {
    applyUserStoreScope,
    getExecutiveDashboard,
    getInteractionAnalytics,
    getSessionDetail,
    getProductIntelligence,
    getStoreZoneIntelligence,
    getBusinessIntelligence,
    getPowerBiWorkspaceData,
    getBiDrillThrough,
    getDigitalTwinState,
    getDigitalTwinJourneys,
    getDigitalTwinGarmentDetail,
    updateTrialRoomStatus,
    recordTwinMirrorInteraction,
  };
}
