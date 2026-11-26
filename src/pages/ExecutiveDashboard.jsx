import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Clock,
  Download,
  ExternalLink,
  Info,
  Layers,
  RadioTower,
  RefreshCw,
  Repeat,
  Shirt,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import {
  Button,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  SectionTabs,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import {
  ChartCard,
  DonutChart,
  HOUR_DAYPART_COLOR,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

const OVERVIEW_KPI_IDS = ['total_sessions', 'unique_dresses', 'avg_duration', 'repeat_rate', 'active_readers'];

const KPI_META = {
  total_sessions: { icon: Layers, label: 'Total Interaction Sessions', path: '/analytics/overview' },
  unique_dresses: { icon: Shirt, label: 'Unique Products Interacted', path: '/analytics/preferences' },
  avg_duration: { icon: Clock, label: 'Average Interaction Duration', path: '/analytics/duration' },
  repeat_rate: { icon: Repeat, label: 'Repeat Engagement Rate', path: '/analytics/repeat' },
  active_readers: { icon: RadioTower, label: 'Active RFID Readers', path: '/rfid/health' },
};

function capDonutSegments(items = [], maxSegments = 5) {
  if (items.length <= maxSegments) return items;
  const top = items.slice(0, maxSegments);
  const restSessions = items.slice(maxSegments).reduce((sum, item) => sum + (item.sessions || 0), 0);
  if (restSessions > 0) {
    top.push({ label: 'Other', sessions: restSessions });
  }
  return top;
}

export default function ExecutiveDashboard() {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { filters, updateFilter, catalog } = useFilters();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const [trendMode, setTrendMode] = useState('daily');
  const [trendView, setTrendView] = useState('overall'); // 'overall' | 'departments'
  const [donutMode, setDonutMode] = useState('engagement'); // 'engagement' | 'departments' | 'categories'
  const [selectedDressId, setSelectedDressId] = useState(null);
  const [wsConnected, setWsConnected] = useState(false);

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const qs = buildQuery(filters);
      const execRes = await apiRequest(`/api/analytics/executive${qs}`);
      setData(execRes);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data);
        if (parsed.type === 'rfid:reader_status') {
          loadDashboard(true);
        }
      } catch {
        // ignore ws parse error
      }
    };
    return () => ws.close();
  }, [loadDashboard]);

  async function handleQuickExport() {
    setExporting(true);
    try {
      const res = await apiRequest('/api/reports/export', {
        method: 'POST',
        body: { reportType: 'executive_summary', format: 'csv', filters },
        rawResponse: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `retailpulse_executive_overview_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Report exported', 'Executive overview summary CSV downloaded.');
    } catch (err) {
      toast.error('Export failed', err.message);
    } finally {
      setExporting(false);
    }
  }

  const overviewKpis = (data?.kpis || []).filter((k) => OVERVIEW_KPI_IDS.includes(k.id));
  const sparklineData = (data?.charts?.interactionTrend?.daily || []).slice(-10).map((d) => d.sessions);

  const trendSeries = data?.charts?.interactionTrend?.[trendMode] || [];
  const trendLabels = trendSeries.map((p) => p.bucket);
  const trendValues = trendSeries.map((p) => p.sessions);
  const hasPreviousComparison = trendMode === 'daily' && Boolean(data?.charts?.interactionTrend?.hasPreviousData);
  const prevDailyRaw = data?.charts?.interactionTrend?.previousDaily || [];
  const prevDailyValues = hasPreviousComparison ? trendLabels.map((_, i) => prevDailyRaw[i]?.sessions ?? null) : [];
  const prevDailyLabels = hasPreviousComparison ? trendLabels.map((_, i) => prevDailyRaw[i]?.bucket || '') : [];

  const deptDailySeries = data?.departmentComparison?.dailySeries || [];
  const rankedTopProducts = (data?.charts?.productRanking || data?.charts?.dressRanking || []).slice(0, 8);
  const topZones = (data?.charts?.zonePerformance || []).slice(0, 8);
  const peakHourEntry = [...(data?.charts?.peakHours || [])].sort((a, b) => b.sessions - a.sessions)[0];

  const durationDonut = (data?.charts?.durationDistribution || []).map((d) => ({
    label: d.label.split(' (')[0],
    sessions: d.count || 0,
  }));
  const deptDonut = data?.charts?.departmentDistribution || [];
  const catDonut = capDonutSegments(data?.charts?.categoryDistribution || [], 5);

  const donutItems =
    donutMode === 'engagement'
      ? durationDonut
      : donutMode === 'departments'
        ? deptDonut
        : catDonut;

  const donutColors =
    donutMode === 'departments'
      ? ['#2563EB', '#0D9488']
      : donutMode === 'engagement'
        ? ['#60A5FA', '#2563EB', '#1D4ED8']
        : ['#2563EB', '#0D9488', '#3B82F6', '#F59E0B', '#0284C7', '#94A3B8'];

  const readerStatusCounts = data?.charts?.readerStatus || { online: 0, warning: 0, offline: 0, unknown: 0 };
  const activeReaderDot =
    readerStatusCounts.offline > 0
      ? 'warning'
      : readerStatusCounts.online > 0
        ? 'online'
        : 'offline';

  return (
    <div className="space-y-6">
      <SectionTabs section="overview" />

      <PageHeader
        title="Executive Overview"
        subtitle="Track interaction volume, product engagement, dwell duration, store zone performance, and repeat interest."
        badge={
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
              wsConnected
                ? 'bg-emerald-50 text-[#16A34A] border-emerald-200'
                : 'bg-white text-[#64748B] border-[#E2E8F0]'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-[#16A34A] animate-pulse' : 'bg-[#94A3B8]'}`} />
            {wsConnected ? 'Live Stream' : 'Connected'}
          </span>
        }
        actions={
          <>
            <div className="inline-flex h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]" role="group" aria-label="Collection filter">
              {[
                { val: '', label: 'All' },
                { val: 'men', label: "Men's Wear" },
                { val: 'women', label: "Women's Wear" },
              ].map((opt) => (
                <button
                  key={opt.val || 'all'}
                  type="button"
                  onClick={() => updateFilter({ department: opt.val })}
                  className={`px-2.5 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    (filters.department || '') === opt.val
                      ? 'bg-[#2563EB] text-white font-semibold shadow-xs'
                      : 'text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Dashboard date range"
              value={filters.datePreset}
              onChange={(e) => updateFilter({ datePreset: e.target.value })}
              className="h-9 px-3 text-[13px] font-medium bg-white hover:bg-[#EFF6FF] hover:border-[#2563EB] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="this_month">This Month</option>
              <option value="previous_month">Previous Month</option>
              <option value="custom">Custom Range</option>
            </select>

            <select
              aria-label="Filter by boutique"
              value={filters.storeId}
              onChange={(e) => updateFilter({ storeId: e.target.value })}
              className="h-9 px-3 text-[13px] font-medium bg-white hover:bg-[#EFF6FF] hover:border-[#2563EB] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
            >
              <option value="">All Boutiques</option>
              {catalog.stores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => loadDashboard(true)}>
              Refresh
            </Button>

            {hasPermission('reports.export') && (
              <Button variant="primary" icon={Download} loading={exporting} onClick={handleQuickExport}>
                Export
              </Button>
            )}
          </>
        }
      />

      <FilterBar showPrimaryDateStore={false} collapsibleAdvanced />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadDashboard(false)} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* Compact Honest Data Provenance Bar */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#64748B]">
            <div className="flex items-center gap-2 min-w-0">
              <Info className="w-4 h-4 text-[#2563EB] shrink-0" aria-hidden="true" />
              <span className="truncate">
                <strong className="font-semibold text-[#172033]">Data Scope:</strong>{' '}
                {data.dataNotice.containsSimulatedData
                  ? `${data.dataNotice.simulatedSessionsCount.toLocaleString()} of ${data.dataNotice.totalSessionsCount.toLocaleString()} sessions include simulated data`
                  : 'Live RFID hardware detections'}
                {' • '}
                <span className="font-mono text-[#2563EB]">{data.range.startIso.slice(0, 10)} to {data.range.endIso.slice(0, 10)}</span>
                {' • Measures garment handling, not individual shoppers.'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {data.dataNotice.containsSimulatedData && (
                <StatusBadge status="warning" label="Simulated Data Included" />
              )}
              <Button variant="ghost" size="sm" onClick={() => navigate('/kpis')}>
                Formulas <ExternalLink className="w-3 h-3" />
              </Button>
            </div>
          </div>

          {/* Strictly 5 Essential KPI Cards */}
          <section aria-label="Key Performance Indicators">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
              {overviewKpis.map((kpi) => {
                const meta = KPI_META[kpi.id] || { icon: Activity, label: kpi.title, path: '/analytics/overview' };
                return (
                  <KpiCard
                    key={kpi.id}
                    title={meta.label}
                    value={kpi.value}
                    subValue={kpi.subValue}
                    changePct={kpi.changePct}
                    unit={kpi.unit}
                    tooltip={kpi.definition}
                    icon={meta.icon}
                    statusDot={kpi.id === 'active_readers' ? activeReaderDot : null}
                    comparisonUnavailableText={kpi.id === 'active_readers' ? 'Live fleet status' : 'No prior data'}
                    sparkline={['total_sessions', 'avg_duration'].includes(kpi.id) ? sparklineData : []}
                    onClick={() => navigate(meta.path)}
                  />
                );
              })}
            </div>
          </section>

          {/* Row 1: 1. Customer Engagement Trend + 3. Engagement Distribution */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <ChartCard
              className="xl:col-span-8"
              title="Customer Engagement Trend"
              subtitle={
                trendView === 'departments'
                  ? "Daily qualified sessions split across Women's Wear and Men's Wear"
                  : hasPreviousComparison
                    ? `Qualified ${trendMode} product sessions vs prior period (${data.range.prevStartIso.slice(0, 10)} – ${data.range.prevEndIso.slice(0, 10)})`
                    : `Qualified ${trendMode} product interaction sessions across selected window`
              }
              exportLabels={trendView === 'departments' ? deptDailySeries.map((d) => d.bucket) : trendLabels}
              exportDatasets={
                trendView === 'departments'
                  ? [
                      { label: "Women's Wear", data: deptDailySeries.map((d) => d.women) },
                      { label: "Men's Wear", data: deptDailySeries.map((d) => d.men) },
                    ]
                  : [{ label: `${trendMode} Sessions`, data: trendValues }]
              }
              onViewDetails={() => navigate('/analytics/overview')}
              action={
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTrendView('overall')}
                      className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        trendView === 'overall' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                      }`}
                    >
                      Total
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendView('departments')}
                      className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        trendView === 'departments' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                      }`}
                    >
                      By Collection
                    </button>
                  </div>
                  {trendView === 'overall' && (
                    <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                      {['daily', 'weekly', 'monthly'].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setTrendMode(m)}
                          className={`px-2 py-1 rounded-md font-medium capitalize transition-colors cursor-pointer ${
                            trendMode === m ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              }
            >
              {trendView === 'departments' ? (
                <TrendLineChart
                  labels={deptDailySeries.map((d) => d.bucket)}
                  yLabel="Qualified Sessions"
                  height={265}
                  onPointClick={() => navigate('/analytics/overview')}
                  datasets={[
                    { label: "Women's Wear", data: deptDailySeries.map((d) => d.women), color: '#2563EB', fill: false },
                    { label: "Men's Wear", data: deptDailySeries.map((d) => d.men), color: '#0D9488', fill: false },
                  ]}
                />
              ) : trendMode === 'daily' ? (
                <TrendLineChart
                  labels={trendLabels}
                  yLabel="Qualified Sessions"
                  height={265}
                  priorLabels={prevDailyLabels}
                  onPointClick={() => navigate('/analytics/sessions')}
                  datasets={[
                    { label: 'Current Period', data: trendValues, color: '#2563EB', fill: true },
                    ...(hasPreviousComparison
                      ? [{ label: 'Prior Period', data: prevDailyValues, color: '#94A3B8', dashed: true }]
                      : []),
                  ]}
                />
              ) : (
                <VerticalBarChart
                  labels={trendLabels}
                  yLabel="Qualified Sessions"
                  height={265}
                  onBarClick={() => navigate('/analytics/sessions')}
                  datasets={[{ label: `${trendMode} Sessions`, data: trendValues, color: '#2563EB' }]}
                />
              )}
            </ChartCard>

            <ChartCard
              className="xl:col-span-4"
              title="Engagement Distribution"
              subtitle="Compact segment split across interaction depth, collection, or category"
              exportLabels={donutItems.map((d) => d.label)}
              exportDatasets={[{ label: 'Sessions', data: donutItems.map((d) => d.sessions) }]}
              onViewDetails={() => navigate('/analytics/product-engagement')}
              action={
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                  {[
                    { key: 'engagement', label: 'Depth' },
                    { key: 'departments', label: 'Collection' },
                    { key: 'categories', label: 'Category' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setDonutMode(opt.key)}
                      className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        donutMode === opt.key ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              }
            >
              <DonutChart
                labels={donutItems.map((d) => d.label)}
                values={donutItems.map((d) => d.sessions)}
                colors={donutColors}
                height={265}
                onSliceClick={(idx) => {
                  const item = donutItems[idx];
                  if (donutMode === 'departments' && item?.department) {
                    updateFilter({ department: filters.department === item.department ? '' : item.department });
                  } else if (donutMode === 'categories' && item?.category_id) {
                    const cid = String(item.category_id);
                    updateFilter({ categoryId: filters.categoryId === cid ? '' : cid });
                  } else if (donutMode === 'engagement') {
                    navigate('/analytics/product-engagement');
                  }
                }}
              />
            </ChartCard>
          </div>

          {/* Row 2: 2. Product Engagement Ranking + 4. Store Zone Performance */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartCard
              title="Dress & Product Engagement Ranking"
              subtitle="Top interacted SKUs by qualified sessions — click any bar to inspect details"
              exportLabels={rankedTopProducts.map((d) => d.name)}
              exportDatasets={[{ label: 'Sessions', data: rankedTopProducts.map((d) => d.sessions) }]}
              onViewDetails={() => navigate('/analytics/preferences')}
            >
              <HorizontalBarChart
                labels={rankedTopProducts.map((d) => `#${d.rank} ${d.name}`)}
                values={rankedTopProducts.map((d) => d.sessions)}
                label="Qualified Sessions"
                color="#2563EB"
                height={280}
                onBarClick={(idx) => {
                  const chosen = rankedTopProducts[idx];
                  if (chosen) setSelectedDressId(chosen.id);
                }}
              />
            </ChartCard>

            <ChartCard
              title="Store Zone Performance"
              subtitle="Qualified garment interaction sessions across boutique floor zones"
              exportLabels={topZones.map((z) => z.name)}
              exportDatasets={[{ label: 'Sessions', data: topZones.map((z) => z.sessions) }]}
              onViewDetails={() => navigate('/stores/zone-performance')}
            >
              <HorizontalBarChart
                labels={topZones.map((z) => z.name)}
                values={topZones.map((z) => z.sessions)}
                label="Qualified Sessions"
                color="#0D9488"
                height={280}
                onBarClick={(idx) => {
                  const z = topZones[idx];
                  if (z) {
                    updateFilter({ zoneId: String(z.id) });
                    navigate('/stores/zone-performance');
                  }
                }}
              />
            </ChartCard>
          </div>

          {/* Row 3: 5. Peak Interaction Hours */}
          <ChartCard
            title="Peak Interaction Hours (UTC)"
            subtitle={
              peakHourEntry?.sessions > 0
                ? `Highest garment activity at ${peakHourEntry.label} UTC (${peakHourEntry.sessions} sessions)`
                : 'Hourly interaction volume across the selected measurement period'
            }
            exportLabels={(data.charts.peakHours || []).map((h) => h.label)}
            exportDatasets={[{ label: 'Sessions', data: (data.charts.peakHours || []).map((h) => h.sessions) }]}
            onViewDetails={() => navigate('/bi/peak-hours')}
          >
            <div className="space-y-4">
              <VerticalBarChart
                labels={(data.charts.peakHours || []).map((h) => h.label)}
                yLabel="Qualified Sessions"
                height={220}
                datasets={[
                  {
                    label: 'Hourly Sessions',
                    data: (data.charts.peakHours || []).map((h) => h.sessions),
                    colors: (data.charts.peakHours || []).map((h) => HOUR_DAYPART_COLOR(h.hour)),
                  },
                ]}
              />
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-2 border-t border-[#F1F5F9]">
                {(data.charts.dayparts || []).map((dp) => (
                  <div key={dp.label} className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                    <span className="text-[11px] text-[#64748B] block truncate">{dp.label}</span>
                    <span className="text-[13px] font-semibold text-[#172033] tabular-nums">{dp.sessions} sessions</span>
                  </div>
                ))}
                {(data.charts.weekdayVsWeekend || []).map((w) => (
                  <div key={w.day_type} className="px-3 py-2 rounded-lg bg-white border border-[#E2E8F0]">
                    <span className="text-[11px] text-[#64748B] block">{w.day_type}</span>
                    <span className="text-[13px] font-semibold text-[#2563EB] tabular-nums">
                      {w.sessions} ({w.avg_duration_sec}s avg)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </ChartCard>
        </div>
      )}

      <DressDetailDrawer productId={selectedDressId} onClose={() => setSelectedDressId(null)} />
    </div>
  );
}
