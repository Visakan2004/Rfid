import { ensureAsyncDb } from '../db/connection.js';

function calcGrowthPct(current, previous) {
  if (previous === null || previous === undefined || previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function resolvePeriod(query = {}) {
  const preset = String(query.datePreset || '30d');
  const now = new Date();
  let end = new Date(now);
  let days = 30;

  if (preset === '7d') days = 7;
  else if (preset === '90d') days = 90;
  else if (preset === 'custom' && query.startDate && query.endDate) {
    const s = new Date(`${query.startDate}T00:00:00.000Z`);
    const e = new Date(`${query.endDate}T23:59:59.999Z`);
    if (Number.isFinite(s.getTime()) && Number.isFinite(e.getTime()) && s <= e) {
      days = Math.max(1, Math.round((e.getTime() - s.getTime()) / (24 * 60 * 60 * 1000)));
      const prevEnd = new Date(s.getTime() - 1);
      const prevStart = new Date(prevEnd.getTime() - days * 24 * 60 * 60 * 1000);
      return {
        preset,
        days,
        startIso: s.toISOString(),
        endIso: e.toISOString(),
        prevStartIso: prevStart.toISOString(),
        prevEndIso: prevEnd.toISOString(),
      };
    }
  }

  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - days * 24 * 60 * 60 * 1000);

  return {
    preset,
    days,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    prevStartIso: prevStart.toISOString(),
    prevEndIso: prevEnd.toISOString(),
  };
}

export function createAiIntelligenceService(db) {
  const adb = ensureAsyncDb(db);
  const round1 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 1)` : `ROUND(${expr}, 1)`);

  async function getAiStoreIntelligence(query = {}) {
    const range = resolvePeriod(query);
    const parsedHorizon = Number(query.forecastHorizon);
    const forecastHorizon = [7, 15, 30].includes(parsedHorizon) ? parsedHorizon : 7;
    const analysisTimestamp = new Date().toISOString();

    const store = (await adb.get(`SELECT id, name, code FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`)) || {
      id: 1,
      name: 'StyleHub Fashion Store',
      code: 'SH-STR-01',
    };

    const curSummaryRaw = await adb.get(`
      SELECT
        COUNT(*) AS total_interactions,
        SUM(CASE WHEN outcome = 'SOLD' THEN 1 ELSE 0 END) AS total_sold,
        SUM(CASE WHEN outcome = 'TRIED' THEN 1 ELSE 0 END) AS total_tried,
        SUM(CASE WHEN outcome = 'RETURNED' THEN 1 ELSE 0 END) AS total_returned,
        SUM(CASE WHEN previous_zone_id IS NOT NULL AND previous_zone_id != store_zone_id THEN 1 ELSE 0 END) AS inventory_movement,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_interactions,
        COUNT(DISTINCT substr(first_detected_at, 1, 10)) AS days_with_data
      FROM interaction_sessions
      WHERE store_id = ? AND is_qualified = 1
        AND first_detected_at >= ? AND first_detected_at <= ?
    `, [store.id, range.startIso, range.endIso]);
    const curSummary = {
      total_interactions: Number(curSummaryRaw?.total_interactions || 0),
      total_sold: Number(curSummaryRaw?.total_sold || 0),
      total_tried: Number(curSummaryRaw?.total_tried || 0),
      total_returned: Number(curSummaryRaw?.total_returned || 0),
      inventory_movement: Number(curSummaryRaw?.inventory_movement || 0),
      simulated_interactions: Number(curSummaryRaw?.simulated_interactions || 0),
      days_with_data: Number(curSummaryRaw?.days_with_data || 0),
    };

    const prevSummaryRaw = await adb.get(`
      SELECT
        COUNT(*) AS total_interactions,
        SUM(CASE WHEN outcome = 'SOLD' THEN 1 ELSE 0 END) AS total_sold,
        SUM(CASE WHEN outcome = 'TRIED' THEN 1 ELSE 0 END) AS total_tried,
        SUM(CASE WHEN outcome = 'RETURNED' THEN 1 ELSE 0 END) AS total_returned,
        SUM(CASE WHEN previous_zone_id IS NOT NULL AND previous_zone_id != store_zone_id THEN 1 ELSE 0 END) AS inventory_movement
      FROM interaction_sessions
      WHERE store_id = ? AND is_qualified = 1
        AND first_detected_at >= ? AND first_detected_at <= ?
    `, [store.id, range.prevStartIso, range.prevEndIso]);
    const prevSummary = {
      total_interactions: Number(prevSummaryRaw?.total_interactions || 0),
      total_sold: Number(prevSummaryRaw?.total_sold || 0),
      total_tried: Number(prevSummaryRaw?.total_tried || 0),
      total_returned: Number(prevSummaryRaw?.total_returned || 0),
      inventory_movement: Number(prevSummaryRaw?.inventory_movement || 0),
    };

    const posAggRaw = await adb.get(`
      SELECT
        COUNT(*) AS cnt,
        COUNT(DISTINCT CASE WHEN quantity > 0 THEN transaction_ref END) AS completed_tx,
        COALESCE(SUM(CASE WHEN quantity > 0 THEN quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END), 0) AS returned_units,
        COALESCE(SUM(CASE WHEN quantity > 0 THEN amount ELSE 0 END), 0) AS revenue_inr,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_pos_cnt
      FROM pos_transactions
      WHERE store_id = ? AND purchased_at >= ? AND purchased_at <= ?
    `, [store.id, range.startIso, range.endIso]);
    const posAgg = {
      cnt: Number(posAggRaw?.cnt || 0),
      completed_tx: Number(posAggRaw?.completed_tx || 0),
      units_sold: Number(posAggRaw?.units_sold || 0),
      returned_units: Number(posAggRaw?.returned_units || 0),
      revenue_inr: Number(posAggRaw?.revenue_inr || 0),
      simulated_pos_cnt: Number(posAggRaw?.simulated_pos_cnt || 0),
    };
    const prevPosAggRaw = await adb.get(`
      SELECT
        COALESCE(SUM(CASE WHEN quantity > 0 THEN quantity ELSE 0 END), 0) AS units_sold,
        COALESCE(SUM(CASE WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END), 0) AS returned_units
      FROM pos_transactions
      WHERE store_id = ? AND purchased_at >= ? AND purchased_at <= ?
    `, [store.id, range.prevStartIso, range.prevEndIso]);
    const prevPosAgg = {
      units_sold: Number(prevPosAggRaw?.units_sold || 0),
      returned_units: Number(prevPosAggRaw?.returned_units || 0),
    };

    const posCount = posAgg?.cnt || 0;
    const totalInteractions = curSummary?.total_interactions || 0;
    const totalSold = posCount > 0 ? (posAgg?.units_sold || 0) : (curSummary?.total_sold || 0);
    const prevTotalSold = posCount > 0 ? (prevPosAgg?.units_sold || 0) : (prevSummary?.total_sold || 0);
    const totalTried = curSummary?.total_tried || 0;
    const totalReturned = posCount > 0 && (posAgg?.returned_units || 0) > 0 ? (posAgg.returned_units || 0) : (curSummary?.total_returned || 0);
    const prevTotalReturned = posCount > 0 && (prevPosAgg?.returned_units || 0) > 0 ? (prevPosAgg.returned_units || 0) : (prevSummary?.total_returned || 0);
    const inventoryMovement = curSummary?.inventory_movement || 0;
    const daysWithData = curSummary?.days_with_data || 0;

    const tryBase = totalTried + (curSummary?.total_sold || 0);
    const conversionRatePct = tryBase > 0 && (posCount > 0 || (curSummary?.total_sold || 0) > 0)
      ? Number((((curSummary?.total_sold || 0) / tryBase) * 100).toFixed(1))
      : null;
    const prevTryBase = (prevSummary?.total_tried || 0) + (prevSummary?.total_sold || 0);
    const prevConversionPct = prevTryBase > 0 && (prevSummary?.total_sold || 0) > 0
      ? Number((((prevSummary?.total_sold || 0) / prevTryBase) * 100).toFixed(1))
      : null;

    const returnRatePct = totalSold > 0 && posCount > 0 && (posAgg?.returned_units || 0) > 0
      ? Number(((totalReturned / totalSold) * 100).toFixed(1))
      : totalInteractions > 0
        ? Number(((totalReturned / totalInteractions) * 100).toFixed(1))
        : null;
    const prevReturnRatePct = prevTotalSold > 0 && posCount > 0 && (prevPosAgg?.returned_units || 0) > 0
      ? Number(((prevTotalReturned / prevTotalSold) * 100).toFixed(1))
      : (prevSummary?.total_interactions || 0) > 0
        ? Number(((prevTotalReturned / prevSummary.total_interactions) * 100).toFixed(1))
        : null;

    const hasSufficientHistory = daysWithData >= 3 && totalInteractions >= 10;

    const kpis = [
      {
        id: 'total_interactions',
        title: 'Total RFID Garment Interactions',
        value: totalInteractions,
        unit: 'sessions',
        changePct: calcGrowthPct(totalInteractions, prevSummary?.total_interactions || 0),
        type: 'actual',
      },
      {
        id: 'total_sold',
        title: posAgg?.simulated_pos_cnt > 0 ? 'POS Garments Sold (Synthetic)' : 'Total Garments Sold',
        value: totalSold,
        unit: 'items',
        subValue: posCount > 0 ? `₹${Math.round(posAgg?.revenue_inr || 0).toLocaleString('en-IN')} (${posAgg?.completed_tx || 0} POS tx)` : undefined,
        changePct: calcGrowthPct(totalSold, prevTotalSold),
        type: posAgg?.simulated_pos_cnt > 0 ? 'simulated_pos' : 'actual',
      },
      {
        id: 'total_tried',
        title: 'Total Try-On Sessions',
        value: totalTried,
        unit: 'sessions',
        changePct: calcGrowthPct(totalTried, prevSummary?.total_tried || 0),
        type: 'actual',
      },
      {
        id: 'conversion_rate',
        title: 'Try-On to Purchase Conversion',
        value: conversionRatePct,
        unit: '%',
        changePct: conversionRatePct !== null && prevConversionPct !== null ? calcGrowthPct(conversionRatePct, prevConversionPct) : null,
        type: 'calculated',
      },
      {
        id: 'return_rate',
        title: 'Return Rate',
        value: returnRatePct,
        unit: '%',
        changePct: returnRatePct !== null && prevReturnRatePct !== null ? calcGrowthPct(returnRatePct, prevReturnRatePct) : null,
        type: 'calculated',
      },
      {
        id: 'inventory_movement',
        title: 'Inventory Movement',
        value: inventoryMovement,
        unit: 'transfers',
        changePct: calcGrowthPct(inventoryMovement, prevSummary?.inventory_movement || 0),
        type: 'actual',
      },
    ];

    // 3. Store Performance Analysis
    const dailyTrends = (await adb.all(`
      SELECT
        substr(first_detected_at, 1, 10) AS date,
        COUNT(*) AS interactions,
        SUM(CASE WHEN outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold,
        SUM(CASE WHEN outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried,
        SUM(CASE WHEN outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned
      FROM interaction_sessions
      WHERE store_id = ? AND is_qualified = 1
        AND first_detected_at >= ? AND first_detected_at <= ?
      GROUP BY substr(first_detected_at, 1, 10)
      ORDER BY date ASC
    `, [store.id, range.startIso, range.endIso])).map((r) => ({
      ...r,
      interactions: Number(r.interactions || 0),
      sold: Number(r.sold || 0),
      tried: Number(r.tried || 0),
      returned: Number(r.returned || 0),
    }));

    const categoryPerformance = (await adb.all(`
      SELECT
        c.id AS category_id,
        c.name AS category_name,
        c.department,
        COUNT(s.id) AS interactions,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold,
        SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried,
        SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      WHERE s.store_id = ? AND s.is_qualified = 1
        AND s.first_detected_at >= ? AND s.first_detected_at <= ?
      GROUP BY c.id, c.name, c.department
      ORDER BY interactions DESC
    `, [store.id, range.startIso, range.endIso])).map((c) => {
      const interactions = Number(c.interactions || 0);
      const sold = Number(c.sold || 0);
      const tried = Number(c.tried || 0);
      const returned = Number(c.returned || 0);
      return {
        ...c,
        interactions,
        sold,
        tried,
        returned,
        conversionPct: (tried + sold) > 0 ? Number(((sold / (tried + sold)) * 100).toFixed(1)) : 0,
      };
    });

    const zoneRows = (await adb.all(`
      SELECT
        z.id, z.code, z.name, z.zone_type,
        COUNT(s.id) AS interactions,
        COUNT(DISTINCT s.rfid_tag_id) AS unique_epcs,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold,
        SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried,
        SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned,
        ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec
      FROM store_zones z
      LEFT JOIN interaction_sessions s ON s.store_zone_id = z.id
        AND s.is_qualified = 1 AND s.first_detected_at >= ? AND s.first_detected_at <= ?
      WHERE z.store_id = ? AND z.deleted_at IS NULL
      GROUP BY z.id, z.code, z.name, z.zone_type
      ORDER BY interactions DESC, z.code ASC
    `, [range.startIso, range.endIso, store.id])).map((z) => ({
      ...z,
      interactions: Number(z.interactions || 0),
      unique_epcs: Number(z.unique_epcs || 0),
      sold: Number(z.sold || 0),
      tried: Number(z.tried || 0),
      returned: Number(z.returned || 0),
      avg_duration_sec: Number(z.avg_duration_sec || 0),
    }));

    const maxZoneInt = Math.max(1, ...zoneRows.map((z) => z.interactions || 0));
    const nonZeroZoneCounts = zoneRows.map((z) => z.interactions || 0).filter((c) => c > 0).sort((a, b) => a - b);
    const medianZoneInt = nonZeroZoneCounts.length > 0
      ? nonZeroZoneCounts[Math.floor(nonZeroZoneCounts.length / 2)]
      : 0;
    const zoneActivity = zoneRows.map((z) => {
      const tryBaseZ = (z.tried || 0) + (z.sold || 0);
      const conversionPct = tryBaseZ > 0 && (posCount > 0 || z.sold > 0)
        ? Number(((z.sold / tryBaseZ) * 100).toFixed(1))
        : null;
      const status = (z.interactions || 0) === 0
        ? 'No Activity'
        : medianZoneInt > 0 && (z.interactions || 0) < medianZoneInt * 0.5
          ? 'Underperforming'
          : (z.interactions || 0) >= maxZoneInt * 0.7
            ? 'High Traffic'
            : 'Balanced';
      return {
        ...z,
        intensityRatio: Number(((z.interactions || 0) / maxZoneInt).toFixed(2)),
        conversionPct,
        status,
      };
    });
    const underperformingZones = zoneActivity.filter((z) => z.status === 'Underperforming' || z.status === 'No Activity');

    const fittingRoomTrends = (await adb.all(`
      SELECT
        substr(s.first_detected_at, 1, 10) AS date,
        COUNT(*) AS sessions
      FROM interaction_sessions s
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.store_id = ? AND s.is_qualified = 1
        AND s.first_detected_at >= ? AND s.first_detected_at <= ?
        AND (z.zone_type = 'fitting_room' OR s.outcome = 'TRIED')
      GROUP BY substr(s.first_detected_at, 1, 10)
      ORDER BY date ASC
    `, [store.id, range.startIso, range.endIso])).map((r) => ({ ...r, sessions: Number(r.sessions || 0) }));

    const hourExpr = adb.dialect === 'postgres'
      ? "EXTRACT(HOUR FROM s.first_detected_at::timestamptz)::int"
      : "CAST(strftime('%H', s.first_detected_at) AS INTEGER)";
    const hourlyActivity = (await adb.all(`
      SELECT
        ${hourExpr} AS hour,
        COUNT(*) AS interactions,
        SUM(CASE WHEN z.zone_type = 'fitting_room' OR s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS fitting_room_sessions
      FROM interaction_sessions s
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.store_id = ? AND s.is_qualified = 1
        AND s.first_detected_at >= ? AND s.first_detected_at <= ?
      GROUP BY ${hourExpr}
      ORDER BY hour ASC
    `, [store.id, range.startIso, range.endIso])).map((r) => {
      const hr = Number(r.hour || 0);
      return {
        hour: hr,
        label: `${String(hr).padStart(2, '0')}:00`,
        interactions: Number(r.interactions || 0),
        fitting_room_sessions: Number(r.fitting_room_sessions || 0),
      };
    });

    // Product metrics with split-half trend for forecasting
    const midIso = new Date((Date.parse(range.startIso) + Date.parse(range.endIso)) / 2).toISOString();
    const productStats = (await adb.all(`
      SELECT
        p.id, p.sku, p.name, p.stock_status, p.unit_price,
        c.name AS category_name,
        COUNT(s.id) AS interactions,
        SUM(CASE WHEN s.first_detected_at >= ? THEN 1 ELSE 0 END) AS recent_interactions,
        SUM(CASE WHEN s.first_detected_at < ? THEN 1 ELSE 0 END) AS earlier_interactions,
        SUM(CASE WHEN s.outcome = 'SOLD' THEN 1 ELSE 0 END) AS sold,
        SUM(CASE WHEN s.outcome = 'TRIED' THEN 1 ELSE 0 END) AS tried,
        SUM(CASE WHEN s.outcome = 'RETURNED' THEN 1 ELSE 0 END) AS returned,
        ${round1('COALESCE(AVG(s.duration_sec), 0)')} AS avg_duration_sec,
        COUNT(DISTINCT t.id) AS tagged_units
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN rfid_tags t ON t.product_id = p.id
      LEFT JOIN interaction_sessions s ON s.product_id = p.id
        AND s.is_qualified = 1 AND s.first_detected_at >= ? AND s.first_detected_at <= ?
      WHERE p.store_id = ? AND p.deleted_at IS NULL AND p.is_active = 1
      GROUP BY p.id, p.sku, p.name, p.stock_status, p.unit_price, c.name
      ORDER BY interactions DESC
    `, [midIso, midIso, range.startIso, range.endIso, store.id])).map((p) => ({
      ...p,
      unit_price: Number(p.unit_price || 0),
      interactions: Number(p.interactions || 0),
      recent_interactions: Number(p.recent_interactions || 0),
      earlier_interactions: Number(p.earlier_interactions || 0),
      sold: Number(p.sold || 0),
      tried: Number(p.tried || 0),
      returned: Number(p.returned || 0),
      avg_duration_sec: Number(p.avg_duration_sec || 0),
      tagged_units: Number(p.tagged_units || 0),
    }));

    const productRankings = productStats.slice(0, 15);

    // 4. Predictive Analytics (Forecasting Engine — supports 7, 15, and 30 day horizons)
    const scaleToHorizon = forecastHorizon / Math.max(1, range.days);
    const demandForecasts = productStats.slice(0, 20).map((p) => {
      const earlier = p.earlier_interactions || 0;
      const recent = p.recent_interactions || 0;
      const momentum = earlier > 0 ? (recent - earlier) / earlier : (recent > 0 ? 0.25 : 0);
      const baseHorizon = (p.interactions || 0) * scaleToHorizon;
      const predictedEngagement = Math.max(0, Math.round(baseHorizon * (1 + Math.max(-0.4, Math.min(0.6, momentum * 0.5)))));
      const tryBaseP = (p.tried || 0) + (p.sold || 0);
      const estConv = tryBaseP > 0 && (posCount > 0 || p.sold > 0) ? (p.sold / tryBaseP) : 0.22;
      const predictedDemand = Math.max(0, Math.round(predictedEngagement * Math.max(0.15, estConv)));
      const confidence = p.interactions >= 12 && hasSufficientHistory ? 'High' : p.interactions >= 5 ? 'Medium' : 'Low';
      const inv = p.tagged_units || (p.stock_status === 'out_of_stock' ? 0 : p.stock_status === 'low_stock' ? 2 : 6);
      const dailyDemandRate = predictedDemand / forecastHorizon;
      const daysOfCover = dailyDemandRate > 0 ? Number((inv / dailyDemandRate).toFixed(1)) : null;

      let suggestedAction = 'Monitor Demand';
      let reorderUrgency = 'Healthy';
      if ((daysOfCover !== null && daysOfCover <= 7) || (predictedDemand > inv * 1.2 && p.interactions >= 5)) {
        suggestedAction = 'Restock Priority';
        reorderUrgency = 'Urgent';
      } else if (daysOfCover !== null && daysOfCover <= 14) {
        suggestedAction = 'Schedule Replenishment';
        reorderUrgency = 'Soon';
      } else if (momentum > 0.2) {
        suggestedAction = 'Increase Floor Placement';
      } else if (momentum < -0.25) {
        suggestedAction = 'Review / Markdown';
      }

      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        categoryName: p.category_name,
        currentInventory: inv,
        stockStatus: p.stock_status,
        historicalEngagement: p.interactions,
        predictedEngagement,
        predictedDemand,
        daysOfCover,
        reorderUrgency,
        forecastPeriod: `Next ${forecastHorizon} Days`,
        confidence,
        trendPct: Number((momentum * 100).toFixed(1)),
        suggestedAction,
      };
    });

    const replenishmentForecasts = demandForecasts
      .filter((d) => d.reorderUrgency !== 'Healthy' || d.currentInventory <= 2)
      .slice(0, 8);

    // Actual vs Forecast daily time-series
    const recentWindow = dailyTrends.slice(-14);
    const avgDailyInt = dailyTrends.length > 0
      ? dailyTrends.reduce((s, d) => s + (d.interactions || 0), 0) / dailyTrends.length
      : 0;
    const firstHalfAvg = dailyTrends.length >= 4
      ? dailyTrends.slice(0, Math.floor(dailyTrends.length / 2)).reduce((s, d) => s + d.interactions, 0) / Math.floor(dailyTrends.length / 2)
      : avgDailyInt;
    const secondHalfAvg = dailyTrends.length >= 4
      ? dailyTrends.slice(Math.floor(dailyTrends.length / 2)).reduce((s, d) => s + d.interactions, 0) / Math.ceil(dailyTrends.length / 2)
      : avgDailyInt;
    const trendSlope = firstHalfAvg > 0 ? Math.max(-0.25, Math.min(0.35, (secondHalfAvg - firstHalfAvg) / firstHalfAvg)) : 0;

    const lastActualDate = dailyTrends.length > 0
      ? new Date(`${dailyTrends[dailyTrends.length - 1].date}T00:00:00.000Z`)
      : new Date();
    const forecastPoints = [];
    for (let i = 1; i <= forecastHorizon; i++) {
      const dt = new Date(lastActualDate.getTime() + i * 86400000);
      const decayFactor = 1 + trendSlope * Math.min(1, i / forecastHorizon) * 0.5;
      const expected = Math.max(0, Math.round(avgDailyInt * decayFactor));
      forecastPoints.push({
        date: dt.toISOString().slice(0, 10),
        actual: null,
        forecast: expected,
        lowerBound: Math.max(0, Math.round(expected * 0.8)),
        upperBound: Math.round(expected * 1.2),
        dataType: 'predicted',
      });
    }
    const engagementSeries = [
      ...recentWindow.map((d) => ({
        date: d.date,
        actual: d.interactions,
        forecast: null,
        lowerBound: null,
        upperBound: null,
        dataType: (curSummary?.simulated_interactions || 0) > 0 ? 'simulated' : 'observed',
      })),
      ...forecastPoints,
    ];

    // Walk-forward historical backtest on dailyTrends (3-day moving average)
    let modelPerformance = {
      available: false,
      mae: null,
      mapePct: null,
      directionalAccuracyPct: null,
      evaluatedDays: 0,
      methodology: '3-day moving average walk-forward backtest',
      note: 'Requires at least 6 days of telemetry for historical model validation.',
    };
    if (dailyTrends.length >= 6) {
      let absErrSum = 0;
      let pctErrSum = 0;
      let pctCount = 0;
      let dirCorrect = 0;
      let dirTotal = 0;
      for (let i = 3; i < dailyTrends.length; i++) {
        const pred = (dailyTrends[i - 1].interactions + dailyTrends[i - 2].interactions + dailyTrends[i - 3].interactions) / 3;
        const actual = dailyTrends[i].interactions;
        absErrSum += Math.abs(actual - pred);
        if (actual > 0) {
          pctErrSum += Math.abs(actual - pred) / actual;
          pctCount += 1;
        }
        const actualDir = actual - dailyTrends[i - 1].interactions;
        const predDir = pred - dailyTrends[i - 1].interactions;
        if ((actualDir >= 0 && predDir >= 0) || (actualDir < 0 && predDir < 0)) dirCorrect += 1;
        dirTotal += 1;
      }
      const evaluatedDays = dailyTrends.length - 3;
      modelPerformance = {
        available: true,
        mae: Number((absErrSum / evaluatedDays).toFixed(1)),
        mapePct: pctCount > 0 ? Number(((pctErrSum / pctCount) * 100).toFixed(1)) : null,
        directionalAccuracyPct: dirTotal > 0 ? Number(((dirCorrect / dirTotal) * 100).toFixed(1)) : null,
        evaluatedDays,
        methodology: '3-day moving average walk-forward backtest on observed window',
        note: `Validated across ${evaluatedDays} historical days.`,
      };
    }

    const totalFittingRoomSessions = fittingRoomTrends.reduce((s, d) => s + (d.sessions || 0), 0);
    const avgDailyFitting = Number((totalFittingRoomSessions / Math.max(1, daysWithData)).toFixed(1));
    const fittingRoomForecast = {
      horizonDays: forecastHorizon,
      currentDailyAvg: avgDailyFitting,
      projectedTotalSessions: Math.round(avgDailyFitting * forecastHorizon * (1 + trendSlope * 0.3)),
      projectedDailyAvg: Number((avgDailyFitting * (1 + trendSlope * 0.3)).toFixed(1)),
      utilizationSharePct: totalInteractions > 0 ? Number(((totalFittingRoomSessions / totalInteractions) * 100).toFixed(1)) : 0,
      confidence: hasSufficientHistory ? 'High' : 'Low',
    };

    const highTryLowConversion = productStats
      .filter((p) => p.tried >= 2 && (p.tried / Math.max(1, p.sold + p.tried)) >= 0.65)
      .sort((a, b) => b.tried - a.tried)
      .slice(0, 8)
      .map((p) => ({
        ...p,
        conversionPct: Number(((p.sold / Math.max(1, p.sold + p.tried)) * 100).toFixed(1)),
      }));

    const fastMoving = demandForecasts.filter((d) => d.historicalEngagement >= 8).slice(0, 6);
    const slowMoving = [...productStats]
      .filter((p) => p.interactions <= 2)
      .slice(0, 6)
      .map((p) => ({
        productId: p.id,
        name: p.name,
        sku: p.sku,
        interactions: p.interactions,
        stockStatus: p.stock_status,
        recommendation: 'Reposition to high-traffic display zone',
      }));
    const lowStockHighEngagement = demandForecasts
      .filter((d) => (d.stockStatus === 'low_stock' || d.stockStatus === 'out_of_stock' || d.currentInventory <= 2) && d.historicalEngagement >= 4)
      .slice(0, 6);
    const overstockRisk = demandForecasts
      .filter((d) => d.currentInventory >= 4 && d.predictedDemand <= 1)
      .slice(0, 6);

    const hourlyForecast = hourlyActivity.map((h) => {
      const avgPerDay = Number(((h.interactions || 0) / Math.max(1, daysWithData)).toFixed(1));
      const margin = Math.max(1, Math.round(avgPerDay * 0.25));
      return {
        hour: h.hour,
        label: h.label,
        expectedInteractions: avgPerDay,
        uncertaintyRange: `±${margin}`,
        expectedFittingRoom: Number(((h.fitting_room_sessions || 0) / Math.max(1, daysWithData)).toFixed(1)),
      };
    });

    // 5. Behaviour Intelligence (Anonymous)
    const mostTried = [...productStats].sort((a, b) => b.tried - a.tried).slice(0, 6);
    const mostHandled = productStats.slice(0, 6);
    const repeatedlyReturned = [...productStats].filter((p) => p.returned > 0).sort((a, b) => b.returned - a.returned).slice(0, 6);

    // 6. Zone Transitions
    const zoneTransitions = (await adb.all(`
      SELECT
        pz.code AS from_code, pz.name AS from_zone,
        z.code AS to_code, z.name AS to_zone,
        COUNT(*) AS transitions
      FROM interaction_sessions s
      JOIN store_zones pz ON pz.id = s.previous_zone_id
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.store_id = ? AND s.is_qualified = 1
        AND s.previous_zone_id IS NOT NULL AND pz.id != z.id
        AND s.first_detected_at >= ? AND s.first_detected_at <= ?
      GROUP BY pz.id, pz.code, pz.name, z.id, z.code, z.name
      ORDER BY transitions DESC
      LIMIT 10
    `, [store.id, range.startIso, range.endIso])).map((r) => ({ ...r, transitions: Number(r.transitions || 0) }));

    // 7. Evidence-Based AI Insights & Recommendations (every insight includes Finding, Supporting data, Business impact, Recommended action, Confidence)
    const insights = [];
    const simInteractions = curSummary?.simulated_interactions || 0;
    const obsInteractions = Math.max(0, totalInteractions - simInteractions);
    const defaultConf = hasSufficientHistory ? 'High' : totalInteractions >= 5 ? 'Medium' : 'Low';

    // 7a. Executive performance summary
    if (totalInteractions > 0) {
      const growth = calcGrowthPct(totalInteractions, prevSummary?.total_interactions || 0);
      const convText = conversionRatePct !== null ? `${conversionRatePct}% try-on conversion` : 'POS conversion pending';
      insights.push({
        id: 'exec-summary',
        category: 'Executive Summary',
        title: growth !== null
          ? `Store engagement ${growth >= 0 ? 'grew' : 'declined'} ${growth >= 0 ? `+${growth}%` : `${growth}%`} vs. prior ${range.days}-day period`
          : `Recorded ${totalInteractions.toLocaleString()} qualified garment interactions across ${daysWithData} days`,
        finding: `${totalInteractions.toLocaleString()} garment sessions (${totalSold} sold, ${totalTried} try-ons, ${totalReturned} returns) with ${convText}.`,
        whatHappened: `${totalInteractions.toLocaleString()} garment sessions (${totalSold} sold, ${totalTried} try-ons, ${totalReturned} returns) with ${convText}.`,
        supportingData: `${obsInteractions.toLocaleString()} observed + ${simInteractions.toLocaleString()} simulated sessions across ${daysWithData} active days; ${posCount} POS transactions.`,
        businessImpact: 'Establishes the baseline velocity of garment handling, fitting-room demand, and sell-through across the store.',
        whyItMatters: 'Establishes the baseline velocity of garment handling, fitting-room demand, and sell-through across the store.',
        recommendedAction: growth !== null && growth < -10
          ? 'Review floor merchandising in underperforming zones and refresh front-of-store displays.'
          : 'Maintain replenishment cadence on top-moving SKUs and monitor fitting-room conversion.',
        confidence: defaultConf,
        priority: 'Medium',
      });
    }

    // 7b. High-engagement, low-conversion product/category
    const lowConvCat = categoryPerformance.find((c) => c.tried >= 5 && c.conversionPct < 35);
    if (lowConvCat) {
      insights.push({
        id: 'cat-low-conv',
        category: 'High-Engagement / Low-Conversion',
        title: `${lowConvCat.category_name} shows high try-ons with low POS conversion`,
        finding: `${lowConvCat.tried} try-on sessions resulted in ${lowConvCat.sold} confirmed sales (${lowConvCat.conversionPct}% conversion).`,
        whatHappened: `${lowConvCat.tried} try-on sessions resulted in ${lowConvCat.sold} confirmed sales (${lowConvCat.conversionPct}% conversion).`,
        supportingData: `${lowConvCat.interactions} total interactions in ${lowConvCat.category_name} over the selected ${range.days}-day window.`,
        businessImpact: 'High fitting-room interest without checkout completion indicates potential sizing gaps, pricing friction, or fit issues.',
        whyItMatters: 'High fitting-room interest without checkout completion indicates potential sizing gaps, pricing friction, or fit issues.',
        recommendedAction: 'Audit size availability in fitting-room stock and enable Smart Mirror alternative-size prompts for this category.',
        confidence: lowConvCat.interactions >= 20 && hasSufficientHistory ? 'High' : 'Medium',
        priority: 'High',
      });
    } else if (highTryLowConversion.length > 0) {
      const topGap = highTryLowConversion[0];
      insights.push({
        id: 'sku-low-conv',
        category: 'High-Engagement / Low-Conversion',
        title: `${topGap.name} has high try-on volume with ${topGap.conversionPct}% conversion`,
        finding: `${topGap.tried} try-on sessions produced ${topGap.sold} POS-verified purchases.`,
        whatHappened: `${topGap.tried} try-on sessions produced ${topGap.sold} POS-verified purchases.`,
        supportingData: `SKU ${topGap.sku}: ${topGap.interactions} total interactions, ${topGap.avg_duration_sec}s avg dwell.`,
        businessImpact: 'Closing the try-on-to-purchase gap on high-interest SKUs yields immediate revenue lift without extra traffic.',
        whyItMatters: 'Closing the try-on-to-purchase gap on high-interest SKUs yields immediate revenue lift without extra traffic.',
        recommendedAction: `Check size run completeness for ${topGap.sku} and train associates on styling alternatives.`,
        confidence: topGap.tried >= 5 ? 'High' : 'Medium',
        priority: 'High',
      });
    }

    // 7c. Underperforming collection detection (Men's vs Women's)
    const deptGroups = {};
    for (const c of categoryPerformance) {
      const dept = c.department || 'unassigned';
      if (!deptGroups[dept]) deptGroups[dept] = { interactions: 0, sold: 0, tried: 0 };
      deptGroups[dept].interactions += c.interactions || 0;
      deptGroups[dept].sold += c.sold || 0;
      deptGroups[dept].tried += c.tried || 0;
    }
    const deptEntries = Object.entries(deptGroups).filter(([k]) => k === 'men' || k === 'women');
    if (deptEntries.length === 2) {
      const sortedDept = deptEntries.sort((a, b) => a[1].interactions - b[1].interactions);
      const [lowName, lowStats] = sortedDept[0];
      const [highName, highStats] = sortedDept[1];
      if (highStats.interactions > 0 && lowStats.interactions < highStats.interactions * 0.75) {
        const gapPct = Number((((highStats.interactions - lowStats.interactions) / highStats.interactions) * 100).toFixed(1));
        const labelLow = lowName === 'men' ? "Men's Collection" : "Women's Collection";
        const labelHigh = highName === 'men' ? "Men's Collection" : "Women's Collection";
        insights.push({
          id: 'underperforming-collection',
          category: 'Underperforming Collection',
          title: `${labelLow} trails ${labelHigh} by ${gapPct}% in engagement`,
          finding: `${labelLow} recorded ${lowStats.interactions.toLocaleString()} sessions vs. ${highStats.interactions.toLocaleString()} in ${labelHigh}.`,
          whatHappened: `${labelLow} recorded ${lowStats.interactions.toLocaleString()} sessions vs. ${highStats.interactions.toLocaleString()} in ${labelHigh}.`,
          supportingData: `${lowStats.sold} sold and ${lowStats.tried} try-on sessions in ${labelLow} over ${range.days} days.`,
          businessImpact: 'Imbalanced collection engagement reduces floor space productivity and slows inventory turnover.',
          whyItMatters: 'Imbalanced collection engagement reduces floor space productivity and slows inventory turnover.',
          recommendedAction: `Rotate featured mannequins and front-zone tables for ${labelLow} to increase discovery.`,
          confidence: hasSufficientHistory ? 'High' : 'Medium',
          priority: 'Medium',
        });
      }
    }

    // 7d. Product demand analysis
    const risingProduct = demandForecasts.find((d) => d.trendPct >= 20 && d.historicalEngagement >= 5) || demandForecasts[0];
    if (risingProduct && risingProduct.historicalEngagement > 0) {
      insights.push({
        id: 'rising-demand',
        category: 'Product Demand',
        title: risingProduct.trendPct >= 20
          ? `Rising demand detected for ${risingProduct.name}`
          : `Top demand driver: ${risingProduct.name}`,
        finding: risingProduct.trendPct >= 20
          ? `Engagement grew by +${risingProduct.trendPct}% in the second half of the analysis period.`
          : `Led catalog demand with ${risingProduct.historicalEngagement} interactions and ${risingProduct.predictedDemand} projected ${forecastHorizon}d units.`,
        whatHappened: risingProduct.trendPct >= 20
          ? `Engagement grew by +${risingProduct.trendPct}% in the second half of the analysis period.`
          : `Led catalog demand with ${risingProduct.historicalEngagement} interactions.`,
        supportingData: `${risingProduct.historicalEngagement} recorded sessions; projected ${risingProduct.predictedDemand} demand over the next ${forecastHorizon} days (${risingProduct.confidence} confidence).`,
        businessImpact: 'Accelerating demand can deplete floor inventory before scheduled replenishment.',
        whyItMatters: 'Accelerating demand can deplete floor inventory before scheduled replenishment.',
        recommendedAction: `Verify backroom stock for SKU ${risingProduct.sku} (${risingProduct.currentInventory} tagged units) and prioritize floor replenishment.`,
        confidence: risingProduct.confidence,
        priority: 'High',
      });
    }

    // 7e. Store zone performance analysis
    if (zoneActivity.length >= 2) {
      const topZ = zoneActivity[0];
      const lowZ = underperformingZones[0] || zoneActivity[zoneActivity.length - 1];
      if (topZ.interactions > 0 && lowZ && lowZ.id !== topZ.id) {
        insights.push({
          id: 'zone-performance',
          category: 'Store Zone Performance',
          title: `${topZ.name} leads store traffic while ${lowZ.name} is underutilized`,
          finding: `${topZ.name} captured ${topZ.interactions.toLocaleString()} sessions (${topZ.unique_epcs} EPCs), compared to ${lowZ.interactions.toLocaleString()} in ${lowZ.name}.`,
          whatHappened: `${topZ.name} captured ${topZ.interactions.toLocaleString()} sessions vs. ${lowZ.interactions.toLocaleString()} in ${lowZ.name}.`,
          supportingData: `${topZ.name} avg dwell ${topZ.avg_duration_sec}s; ${lowZ.name} status: ${lowZ.status}.`,
          businessImpact: 'Uneven zone traffic leaves high-margin inventory unseen in low-traffic corners.',
          whyItMatters: 'Uneven zone traffic leaves high-margin inventory unseen in low-traffic corners.',
          recommendedAction: `Cross-merchandise high-interest arrivals into ${lowZ.name} and verify overhead reader coverage.`,
          confidence: hasSufficientHistory ? 'High' : 'Medium',
          priority: 'Medium',
        });
      }
    }

    // 7f. Peak interaction hour analysis
    const peakHour = [...hourlyActivity].sort((a, b) => b.interactions - a.interactions)[0];
    if (peakHour && peakHour.interactions > 0) {
      insights.push({
        id: 'peak-fitting-hour',
        category: 'Peak Interaction Hour',
        title: `Peak store & fitting-room activity occurs around ${peakHour.label}`,
        finding: `${peakHour.interactions} store interactions (${peakHour.fitting_room_sessions} fitting-room sessions) occurred during the ${peakHour.label} hour.`,
        whatHappened: `${peakHour.interactions} store interactions (${peakHour.fitting_room_sessions} fitting-room sessions) occurred during ${peakHour.label}.`,
        supportingData: `Averaged across ${daysWithData} active days in the ${range.days}-day window.`,
        businessImpact: 'Concentrated traffic increases fitting-room wait times and missed size-assistance opportunities.',
        whyItMatters: 'Concentrated traffic increases fitting-room wait times and missed size-assistance opportunities.',
        recommendedAction: `Schedule additional floor associate coverage near fitting rooms between ${peakHour.label} and +2 hours.`,
        confidence: daysWithData >= 5 ? 'High' : 'Medium',
        priority: 'Medium',
      });
    }

    // 7g. Unusual RFID activity detection (offline readers or return spikes)
    const offlineReaders = await adb.all(`
      SELECT reader_code, name, status
      FROM rfid_readers
      WHERE store_id = ? AND deleted_at IS NULL AND is_active = 1 AND status IN ('offline', 'disconnected')
    `, [store.id]);
    if (offlineReaders.length > 0) {
      insights.push({
        id: 'offline-readers',
        category: 'Unusual RFID Activity',
        title: `${offlineReaders.length} RFID reader${offlineReaders.length > 1 ? 's' : ''} not reporting events`,
        finding: `Readers (${offlineReaders.map((r) => r.reader_code).join(', ')}) are currently ${offlineReaders[0].status}.`,
        whatHappened: `Readers (${offlineReaders.map((r) => r.reader_code).join(', ')}) are currently ${offlineReaders[0].status}.`,
        supportingData: `${offlineReaders.length} active hardware profile(s) missing recent heartbeats.`,
        businessImpact: 'Unreporting readers create blind spots in zone telemetry and inventory movement tracking.',
        whyItMatters: 'Unreporting readers create blind spots in zone telemetry and inventory movement tracking.',
        recommendedAction: 'Open RFID Device Center → Run Test Connection and verify PoE/network connectivity.',
        confidence: 'High',
        priority: 'High',
      });
    }

    if (repeatedlyReturned.length > 0) {
      const topRet = repeatedlyReturned[0];
      const retPct = Number(((topRet.returned / Math.max(1, topRet.interactions)) * 100).toFixed(1));
      insights.push({
        id: 'high-returns',
        category: 'Unusual RFID Activity',
        title: `Elevated return-to-rack activity on ${topRet.name}`,
        finding: `${topRet.returned} sessions returned ${topRet.name} back to display racks without purchase (${retPct}% return rate).`,
        whatHappened: `${topRet.returned} sessions returned ${topRet.name} back to display racks without purchase.`,
        supportingData: `${topRet.interactions} total interactions (${retPct}% return rate).`,
        businessImpact: 'Repeated returns after handling or try-ons may signal merchandising, sizing, or fit mismatch.',
        whyItMatters: 'Repeated returns after handling or try-ons may signal merchandising, sizing, or fit mismatch.',
        recommendedAction: 'Review garment fit feedback and pair with complementary styling suggestions on the Smart Mirror.',
        confidence: topRet.interactions >= 8 ? 'High' : 'Medium',
        priority: 'Medium',
      });
    }

    return {
      analysisTimestamp,
      store,
      range,
      forecastHorizon,
      dataSufficiency: {
        hasSufficientHistory,
        totalInteractions,
        observedInteractionsCount: obsInteractions,
        simulatedInteractionsCount: simInteractions,
        daysWithData,
        posTransactionsCount: posCount,
        message: hasSufficientHistory
          ? `Forecasts derived from ${totalInteractions.toLocaleString()} qualified RFID sessions (${obsInteractions.toLocaleString()} observed, ${simInteractions.toLocaleString()} simulated) across ${daysWithData} active days.`
          : 'Insufficient historical data for reliable forecasting. Collect at least 3 days and 10+ qualified RFID sessions.',
      },
      kpis,
      performance: {
        dailyTrends,
        outcomeSplit: { sold: totalSold, tried: totalTried, returned: totalReturned },
        categoryPerformance,
        zoneActivity,
        fittingRoomTrends,
        productRankings,
        hourlyActivity,
      },
      forecasting: {
        horizonDays: forecastHorizon,
        demandForecasts,
        replenishmentForecasts,
        engagementSeries,
        fittingRoomForecast,
        modelPerformance,
        highTryLowConversion,
        inventoryRisk: {
          fastMoving,
          slowMoving,
          lowStockHighEngagement,
          overstockRisk,
        },
        hourlyForecast,
      },
      behaviour: {
        mostTried,
        mostHandled,
        repeatedlyReturned,
        categoryEngagement: categoryPerformance,
      },
      zoneIntelligence: {
        zones: zoneActivity,
        mostActive: zoneActivity[0] || null,
        leastActive: zoneActivity[zoneActivity.length - 1] || null,
        underperformingZones,
        fittingRoomUtilization: {
          totalSessions: totalFittingRoomSessions,
          shareOfStorePct: fittingRoomForecast.utilizationSharePct,
          avgDailySessions: avgDailyFitting,
          peakHour: [...hourlyActivity].sort((a, b) => b.fitting_room_sessions - a.fitting_room_sessions)[0]?.label || null,
        },
        zoneTransitions,
      },
      insights,
    };
  }

  async function askStoreAssistant(question = '', query = {}) {
    const q = String(question || '').trim().toLowerCase();
    const intel = await getAiStoreIntelligence(query);

    if (!q) {
      return {
        answer: 'Ask a question about top-performing garments, try-on conversion, zone activity, restocking, 7-day forecasts, or return anomalies.',
        supportingTable: null,
        chartData: null,
      };
    }

    if (q.includes('try') && (q.includes('low') || q.includes('conversion'))) {
      const items = intel.forecasting.highTryLowConversion.slice(0, 5);
      if (items.length === 0) {
        return {
          answer: 'No products currently show high try-on volume with low conversion in the selected window.',
          supportingTable: null,
          chartData: null,
        };
      }
      return {
        answer: `Found ${items.length} garments with high try-on engagement and lower POS conversion. Leading item: ${items[0].name} (${items[0].tried} try-ons, ${items[0].conversionPct}% conversion).`,
        supportingTable: {
          columns: ['Product', 'SKU', 'Try-Ons', 'Sold', 'Conversion %'],
          rows: items.map((i) => [i.name, i.sku, i.tried, i.sold, `${i.conversionPct}%`]),
        },
        chartData: null,
      };
    }

    if (q.includes('restock') || q.includes('inventory') || q.includes('stock')) {
      const restock = intel.forecasting.demandForecasts.filter((d) => d.suggestedAction === 'Restock Priority').slice(0, 6);
      const list = restock.length > 0 ? restock : intel.forecasting.demandForecasts.slice(0, 5);
      return {
        answer: restock.length > 0
          ? `${restock.length} products are flagged as Restock Priority based on predicted 7-day demand vs current tagged inventory.`
          : `No urgent restock deficits detected; top demand products are listed below based on ${intel.range.days}-day RFID telemetry.`,
        supportingTable: {
          columns: ['Product', 'Current Inv', 'Predicted 7d', 'Confidence', 'Action'],
          rows: list.map((d) => [d.name, d.currentInventory, d.predictedDemand, d.confidence, d.suggestedAction]),
        },
        chartData: null,
      };
    }

    if (q.includes('zone') || q.includes('active')) {
      const topZones = intel.zoneIntelligence.zones.slice(0, 6);
      const top = topZones[0];
      return {
        answer: top
          ? `The most active zone is ${top.code} (${top.name}) with ${top.interactions} qualified interactions and ${top.unique_epcs} unique EPCs.`
          : 'No zone activity recorded in the selected period.',
        supportingTable: {
          columns: ['Zone', 'Name', 'Interactions', 'Unique EPCs', 'Sold'],
          rows: topZones.map((z) => [z.code, z.name, z.interactions, z.unique_epcs, z.sold]),
        },
        chartData: {
          label: 'Zone Interactions',
          labels: topZones.map((z) => z.code),
          values: topZones.map((z) => z.interactions),
        },
      };
    }

    if (q.includes('predict') || q.includes('forecast') || q.includes('next 7')) {
      if (!intel.dataSufficiency.hasSufficientHistory) {
        return {
          answer: intel.dataSufficiency.message,
          supportingTable: null,
          chartData: null,
        };
      }
      const topForecasts = intel.forecasting.demandForecasts.slice(0, 5);
      return {
        answer: `Next 7-day demand forecast (${intel.dataSufficiency.message}) projects highest activity for ${topForecasts[0]?.name || 'top SKUs'} (${topForecasts[0]?.predictedDemand || 0} expected interactions).`,
        supportingTable: {
          columns: ['Product', 'Historical', '7d Forecast', 'Trend', 'Confidence'],
          rows: topForecasts.map((f) => [f.name, f.historicalEngagement, f.predictedDemand, `${f.trendPct}%`, f.confidence]),
        },
        chartData: null,
      };
    }

    if (q.includes('return')) {
      const ret = intel.behaviour.repeatedlyReturned.slice(0, 5);
      return {
        answer: ret.length > 0
          ? `${ret.length} products recorded return-to-rack events. Highest: ${ret[0].name} with ${ret[0].returned} returned sessions.`
          : 'No unusual return-to-rack activity recorded in this window.',
        supportingTable: ret.length > 0
          ? {
              columns: ['Product', 'SKU', 'Returned', 'Total Interactions'],
              rows: ret.map((r) => [r.name, r.sku, r.returned, r.interactions]),
            }
          : null,
        chartData: null,
      };
    }

    if (q.includes('improve') || q.includes('recommend') || q.includes('should')) {
      const topInsights = intel.insights.slice(0, 4);
      return {
        answer: topInsights.length > 0
          ? `Top ${topInsights.length} evidence-based recommendations from current store telemetry:`
          : 'Store metrics are balanced; no critical anomalies detected in this window.',
        supportingTable: topInsights.length > 0
          ? {
              columns: ['Priority', 'Insight', 'Recommended Action'],
              rows: topInsights.map((i) => [i.priority, i.title, i.recommendedAction]),
            }
          : null,
        chartData: null,
      };
    }

    // Default: Best performing garments
    const topProducts = intel.performance.productRankings.slice(0, 5);
    return {
      answer: topProducts.length > 0
        ? `Top performing garment is ${topProducts[0].name} (${topProducts[0].interactions} interactions, ${topProducts[0].sold} sold, ${topProducts[0].tried} try-ons).`
        : 'No garment interaction data available in the selected window.',
      supportingTable: topProducts.length > 0
        ? {
            columns: ['Product', 'Category', 'Interactions', 'Sold', 'Tried'],
            rows: topProducts.map((p) => [p.name, p.category_name, p.interactions, p.sold, p.tried]),
          }
        : null,
      chartData: null,
    };
  }

  return {
    getAiStoreIntelligence,
    askStoreAssistant,
  };
}
