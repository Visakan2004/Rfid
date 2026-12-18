import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Shirt,
  ShoppingBag,
  Sparkles,
  Tag,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import { DEPARTMENT_SHORT_LABELS } from '../utils/catalogueTaxonomy.js';
import {
  BiToolbar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  SectionTabs,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import {
  ANALYTICS_COLORS,
  ChartCard,
  DEPARTMENT_COLORS,
  DonutChart,
  getCategoryBarColors,
  getDistinctSeriesColors,
  getDurationBandColors,
  getZoneBarColors,
  HOUR_DAYPART_COLOR,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

const EXECUTIVE_KPI_CONFIG = [
  {
    id: 'total_tagged_garments',
    source: 'kpis',
    icon: Tag,
    label: 'Total Tagged Garments',
    path: '/admin/products',
    dot: null,
    dataSource: 'Catalog Tag Registry',
    provenance: 'observed',
  },
  {
    id: 'sold_items',
    source: 'outcomeKpis',
    icon: ShoppingBag,
    label: 'Recorded Sales Events',
    path: '/analytics/sessions?outcome=SOLD',
    dot: 'warning',
  },
  {
    id: 'tried_items',
    source: 'outcomeKpis',
    icon: Sparkles,
    label: 'Try-on Sessions',
    path: '/analytics/sessions?outcome=TRIED',
    dot: null,
  },
  {
    id: 'returned_items',
    source: 'outcomeKpis',
    icon: RotateCcw,
    label: 'Return Events',
    path: '/analytics/sessions?outcome=RETURNED',
    dot: 'warning',
  },
];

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
  const { filters, effectiveFilters, crossFilter, toggleCrossFilter, updateFilter, resetFilters } = useFilters();
  const { status: wsStatus, subscribe } = useWebSocket();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const [trendMode, setTrendMode] = useState('daily');
  const [trendView, setTrendView] = useState('overall');
  const [selectedTrendProductId, setSelectedTrendProductId] = useState('');
  const [trendProductData, setTrendProductData] = useState(null);
  const [productOptions, setProductOptions] = useState([]);
  const [donutMode, setDonutMode] = useState('engagement');
  const [selectedDressId, setSelectedDressId] = useState(null);

  // Recent RFID Events search, filters, pagination & inspection
  const [eventSearch, setEventSearch] = useState('');
  const [eventSourceFilter, setEventSourceFilter] = useState('all');
  const [eventStatusFilter, setEventStatusFilter] = useState('all');
  const [eventPage, setEventPage] = useState(1);
  const [inspectedEvent, setInspectedEvent] = useState(null);

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const qs = buildQuery(effectiveFilters);
      const execRes = await apiRequest(`/api/analytics/executive${qs}`);
      setData(execRes);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [effectiveFilters]);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    apiRequest('/api/products?pageSize=300')
      .then((res) => {
        if (Array.isArray(res?.items)) setProductOptions(res.items);
      })
      .catch(() => {});
    apiRequest('/api/categories')
      .then((res) => {
        if (Array.isArray(res?.items)) setCategories(res.items);
        else if (Array.isArray(res)) setCategories(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedTrendProductId) {
      setTrendProductData(null);
      return;
    }
    let cancelled = false;
    const qs = buildQuery({ ...effectiveFilters, productId: selectedTrendProductId });
    apiRequest(`/api/analytics/executive${qs}`)
      .then((res) => {
        if (!cancelled) setTrendProductData(res);
      })
      .catch(() => {
        if (!cancelled) setTrendProductData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrendProductId, effectiveFilters]);

  useEffect(() => {
    const unsub1 = subscribe('rfid:reader_status', () => loadDashboard(true));
    const unsub2 = subscribe('simulation:state', () => loadDashboard(true));
    const unsub3 = subscribe('hardware_uid_scan', (msg) => {
      const scan = msg?.payload;
      if (!scan?.sessionRecorded || !scan?.productId) return;

      // Optimistically update affected product session count & re-sort Top Five Ranking immediately
      setData((prev) => {
        const list = prev?.charts?.productRanking;
        if (!Array.isArray(list)) return prev;
        const pid = Number(scan.productId);
        const found = list.some((p) => Number(p.id) === pid);
        const nextList = (
          found
            ? list.map((p) => (Number(p.id) === pid ? { ...p, sessions: Number(p.sessions || 0) + 1 } : p))
            : [
                ...list,
                {
                  id: pid,
                  name: scan.productName || 'Tagged Garment',
                  sku: scan.sku || '',
                  department: scan.department || 'women',
                  sessions: 1,
                  avg_duration_sec: 0,
                },
              ]
        )
          .sort(
            (a, b) =>
              Number(b.sessions || 0) - Number(a.sessions || 0) ||
              Number(b.avg_duration_sec || 0) - Number(a.avg_duration_sec || 0) ||
              String(a.name || '').localeCompare(String(b.name || '')) ||
              Number(a.id || 0) - Number(b.id || 0)
          )
          .map((item, idx) => ({ ...item, rank: idx + 1 }));

        return {
          ...prev,
          charts: {
            ...prev.charts,
            productRanking: nextList,
          },
        };
      });

      // Refresh full executive analytics in background for DB-backed consistency
      loadDashboard(true);
    });
    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, [subscribe, loadDashboard]);

  async function handleQuickExport() {
    setExporting(true);
    try {
      const res = await apiRequest('/api/reports/export', {
        method: 'POST',
        body: { reportType: 'executive_summary', format: 'csv', filters: effectiveFilters },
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

  const executiveKpis = EXECUTIVE_KPI_CONFIG
    .map((cfg) => {
      const list = data?.[cfg.source] || [];
      const item = list.find((k) => k.id === cfg.id);
      if (!item) return null;
      return {
        ...cfg,
        ...item,
        label: item.title || cfg.label,
        dataSource: item.dataSource || cfg.dataSource,
        provenance: item.provenance || cfg.provenance,
      };
    })
    .filter(Boolean);
  const recentEvents = data?.recentEvents || [];
  const totalSessions = data?.dataNotice?.totalSessionsCount ?? 0;
  const avail = data?.dataNotice?.dataAvailability || {};

  const trendSource = selectedTrendProductId && trendProductData ? trendProductData : data;
  const trendSeries = trendSource?.charts?.interactionTrend?.[trendMode] || [];
  const trendLabels = trendSeries.map((p) => p.bucket);
  const trendValues = trendSeries.map((p) => p.sessions);
  const hasPreviousComparison = trendMode === 'daily' && Boolean(trendSource?.charts?.interactionTrend?.hasPreviousData);
  const prevDailyRaw = trendSource?.charts?.interactionTrend?.previousDaily || [];
  const prevDailyValues = hasPreviousComparison ? trendLabels.map((_, i) => prevDailyRaw[i]?.sessions ?? null) : [];
  const prevDailyLabels = hasPreviousComparison ? trendLabels.map((_, i) => prevDailyRaw[i]?.bucket || '') : [];

  const availableProducts = productOptions.length > 0 ? productOptions : (data?.charts?.productRanking || []);
  const selectedTrendProduct = availableProducts.find((p) => String(p.id) === String(selectedTrendProductId)) || null;

  const deptDailySeries = trendSource?.departmentComparison?.dailySeries || [];
  const topFiveProducts = (data?.charts?.productRanking || []).slice(0, 5);
  const maxTopProductSessions = Math.max(1, ...topFiveProducts.map((p) => p.sessions || 0));
  const topFiveZones = (data?.charts?.zonePerformance || []).slice(0, 5);
  const peakHours = data?.charts?.peakHours || [];
  const peakHourEntry = [...peakHours].sort((a, b) => b.sessions - a.sessions)[0];
  const tzLabel = data?.timezone?.label || 'Store Local Time';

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
      ? deptDonut.map((d) => DEPARTMENT_COLORS[d.department] || ANALYTICS_COLORS.primary)
      : donutMode === 'engagement'
        ? getDurationBandColors(durationDonut.map((d) => d.label))
        : getCategoryBarColors(catDonut.map((c) => c.label));

  const readerStatusCounts = data?.charts?.readerStatus || { online: 0, simulated: 0, warning: 0, offline: 0, disconnected: 0, unknown: 0 };
  const totalConfiguredReaders = Object.values(readerStatusCounts).reduce((a, b) => a + b, 0);

  const allReaders = data?.charts?.readers || [];
  const physicalReaders = allReaders.filter((r) => !r.isSimulated);
  const simulatedReaders = allReaders.filter((r) => r.isSimulated);
  const readerAlerts = allReaders.filter((r) => ['offline', 'disconnected', 'warning'].includes(r.status) || (r.missed_reads || 0) > 0);

  const filteredEvents = recentEvents.filter((ev) => {
    if (eventSourceFilter === 'physical' && ev.is_simulated) return false;
    if (eventSourceFilter === 'simulated' && !ev.is_simulated) return false;
    if (eventStatusFilter !== 'all' && ev.status !== eventStatusFilter) return false;
    if (eventSearch.trim()) {
      const q = eventSearch.trim().toLowerCase();
      return (
        (ev.product_name || '').toLowerCase().includes(q) ||
        (ev.tag_epc || '').toLowerCase().includes(q) ||
        (ev.reader_code || '').toLowerCase().includes(q) ||
        (ev.zone_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });
  const eventsPerPage = 8;
  const totalEventPages = Math.max(1, Math.ceil(filteredEvents.length / eventsPerPage));
  const safeEventPage = Math.min(eventPage, totalEventPages);
  const pagedEvents = filteredEvents.slice((safeEventPage - 1) * eventsPerPage, safeEventPage * eventsPerPage);

  function renderDiagnosticAction() {
    if (avail.reasonCode === 'invalid_date_range') {
      return (
        <Button variant="secondary" size="sm" icon={RotateCcw} onClick={() => updateFilter({ datePreset: '30d', startDate: '', endDate: '' })}>
          Restore 30-Day Window
        </Button>
      );
    }
    if (avail.reasonCode === 'live_only_no_hardware') {
      return (
        <Button variant="secondary" size="sm" onClick={() => updateFilter({ dataSource: 'all' })}>
          Include Simulated Telemetry
        </Button>
      );
    }
    if (avail.reasonCode === 'no_activity_in_window' && avail.latestSessionAt) {
      return (
        <Button variant="secondary" size="sm" onClick={() => updateFilter({ datePreset: '30d', startDate: '', endDate: '' })}>
          Switch to Last 30 Days
        </Button>
      );
    }
    if (avail.reasonCode === 'filter_no_match') {
      return (
        <Button variant="secondary" size="sm" icon={RotateCcw} onClick={resetFilters}>
          Reset Active Filters
        </Button>
      );
    }
    return (
      <Button variant="secondary" size="sm" onClick={() => navigate('/rfid/zx-oh')}>
        Inspect ZX-OH Reader
      </Button>
    );
  }

  return (
    <div className="space-y-4">
      <SectionTabs section="overview" />

      {/* 1. Compact Page Header and Single-Store Controls */}
      <PageHeader
        title="Executive Overview"
        subtitle="Garment interaction telemetry, zone activity, evidence-based outcomes, and reader health."
        badge={
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${wsStatus === 'connected'
              ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
              : wsStatus === 'connecting'
                ? 'bg-amber-50 text-[#B45309] border-amber-200'
                : 'bg-red-50 text-[#DC2626] border-red-200'
              }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${wsStatus === 'connected'
                ? 'bg-[#16A34A]'
                : wsStatus === 'connecting'
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#EF4444]'
                }`}
            />
            {wsStatus === 'connected' ? 'Live Stream Connected' : wsStatus === 'connecting' ? 'Connecting' : 'Disconnected'}
          </span>
        }
        actions={
          <>
            <div className="inline-flex h-9 rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] p-0.5 text-[12px]" role="group" aria-label="Collection filter">
              {[
                { val: '', label: 'All' },
                { val: 'men', label: "Men's Wear" },
                { val: 'women', label: "Women's Wear" },
                { val: 'kids', label: "Kids' Wear" },
              ].map((opt) => (
                <button
                  key={opt.val || 'all'}
                  type="button"
                  onClick={() => updateFilter({ department: opt.val })}
                  className={`px-2.5 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${(filters.department || '') === opt.val
                    ? 'bg-[#2864DC] text-white font-semibold shadow-xs'
                    : 'text-[#718096] hover:text-[#2864DC] hover:bg-[#EAF1FF]'
                    }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by category"
              value={filters.categoryId || ''}
              onChange={(e) => updateFilter({ categoryId: e.target.value })}
              className="h-9 max-w-[170px] px-2.5 text-[12.5px] font-medium bg-white hover:bg-[#EAF1FF] hover:border-[#2864DC] border border-[#E5EAF1] rounded-lg text-[#172B4D] focus:outline-none focus:border-[#2864DC] transition-colors cursor-pointer"
            >
              <option value="">All Categories</option>
              {(categories.length > 0 ? categories : (data?.charts?.categoryDistribution || []).map((c) => ({ id: c.category_id, name: c.category_name }))).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>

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

            {filters.datePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Start date"
                  value={filters.startDate}
                  onChange={(e) => updateFilter({ startDate: e.target.value })}
                  className="h-9 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB]"
                />
                <span className="text-[12px] text-[#94A3B8]">to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={filters.endDate}
                  onChange={(e) => updateFilter({ endDate: e.target.value })}
                  className="h-9 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}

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

      <FilterBar collapsibleAdvanced showReader />

      <BiToolbar reportType="executive_summary" showReportNav />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadDashboard(false)} />}

      {!loading && !error && data && (
        <div className="space-y-4">
          {/* 2. Executive KPI Cards */}
          <section aria-label="Key Performance Indicators">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
              {executiveKpis.map((kpi) => (
                <KpiCard
                  key={kpi.id}
                  title={kpi.label}
                  value={kpi.value}
                  previousValue={kpi.previousValue}
                  subValue={kpi.subValue || kpi.definition}
                  changePct={kpi.changePct}
                  unit={kpi.unit}
                  tooltip={kpi.definition}
                  dataSource={kpi.dataSource}
                  provenance={kpi.provenance}
                  icon={kpi.icon}
                  statusDot={kpi.dot}
                  comparisonUnavailableText={totalSessions === 0 ? 'No prior data in range' : 'Comparison unavailable'}
                  onClick={() => navigate(kpi.available === false && kpi.unavailablePath ? kpi.unavailablePath : kpi.path)}
                />
              ))}
            </div>
          </section>

          {/* Compact Empty State when zero qualifying sessions (avoids 5 oversized blank charts) */}
          {totalSessions === 0 ? (
            <EmptyState
              compact
              icon={avail.offlineReaders > 0 && avail.totalReaders === avail.offlineReaders ? WifiOff : AlertTriangle}
              title={
                avail.reasonCode === 'invalid_date_range'
                  ? 'Invalid Custom Date Range'
                  : avail.reasonCode === 'live_only_no_hardware'
                    ? 'No Live Hardware Detections Recorded'
                    : avail.reasonCode === 'filter_no_match'
                      ? 'No Sessions Match Active Attribute Filters'
                      : 'No Qualifying Interaction Activity in Selected Window'
              }
              description={
                avail.reasonMessage ||
                'No valid RFID detections grouped into interaction sessions for the active filter criteria.'
              }
              action={renderDiagnosticAction()}
            />
          ) : (
            <>
              {/* 3. Product Engagement Trend */}
              <ChartCard
                title={selectedTrendProduct ? `Product Engagement Trend — ${selectedTrendProduct.name}` : 'Product Engagement Trend'}
                subtitle={
                  selectedTrendProduct
                    ? `Particular product (${selectedTrendProduct.sku}) ${trendMode} sessions`
                    : trendView === 'departments'
                      ? "Daily qualified sessions split across Women's, Men's, and Kids' Wear"
                      : hasPreviousComparison
                        ? `Qualified ${trendMode} sessions vs prior equivalent window (${data.range.prevStartIso.slice(0, 10)} to ${data.range.prevEndIso.slice(0, 10)})`
                        : `Qualified ${trendMode} product interaction sessions`
                }
                exportLabels={trendView === 'departments' ? deptDailySeries.map((d) => d.bucket) : trendLabels}
                exportDatasets={
                  trendView === 'departments'
                    ? [
                      { label: "Women's Wear", data: deptDailySeries.map((d) => d.women || 0) },
                      { label: "Men's Wear", data: deptDailySeries.map((d) => d.men || 0) },
                      { label: "Kids' Wear", data: deptDailySeries.map((d) => d.kids ?? ((d.boys || 0) + (d.girls || 0) + (d.baby || 0))) },
                    ]
                    : [{ label: `${trendMode} Sessions`, data: trendValues }]
                }
                onViewDetails={() => navigate('/analytics/overview')}
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter product engagement trend by product"
                      value={selectedTrendProductId}
                      onChange={(e) => setSelectedTrendProductId(e.target.value)}
                      className="h-7 max-w-[220px] px-2 text-[11px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] cursor-pointer"
                    >
                      <option value="">All Products</option>
                      {availableProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </select>
                    <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setTrendView('overall')}
                        className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${trendView === 'overall' ? 'bg-white text-[#245CE2] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#245CE2]'
                          }`}
                      >
                        Total
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendView('sales')}
                        className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${trendView === 'sales' ? 'bg-white text-[#245CE2] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#245CE2]'
                          }`}
                      >
                        Engagement & Sales
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendView('departments')}
                        className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${trendView === 'departments' ? 'bg-white text-[#245CE2] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#245CE2]'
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
                            className={`px-2 py-1 rounded-md font-medium capitalize transition-colors cursor-pointer ${trendMode === m ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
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
                {trendView === 'sales' ? (
                  <TrendLineChart
                    labels={trendSource?.charts?.interactionTrend?.daily?.map((d) => d.bucket) || []}
                    yLabel="Sessions"
                    height={235}
                    onPointClick={() => navigate('/analytics/sessions')}
                    datasets={[
                      { label: 'Total Engagement', data: (trendSource?.charts?.interactionTrend?.daily || []).map((d) => d.sessions), color: ANALYTICS_COLORS.primary, fill: true },
                      { label: 'Try-on Sessions', data: (trendSource?.charts?.interactionTrend?.daily || []).map((d) => d.tried || 0), color: ANALYTICS_COLORS.smartMirror, fill: false },
                      { label: 'Sold Items', data: (trendSource?.charts?.interactionTrend?.daily || []).map((d) => d.sold || 0), color: ANALYTICS_COLORS.success, fill: false },
                    ]}
                  />
                ) : trendView === 'departments' ? (
                  <TrendLineChart
                    labels={deptDailySeries.map((d) => d.bucket)}
                    yLabel="Qualified Sessions"
                    height={235}
                    onPointClick={() => navigate('/analytics/overview')}
                    datasets={[
                      { label: "Women's Wear", data: deptDailySeries.map((d) => d.women || 0), color: DEPARTMENT_COLORS.women, fill: false },
                      { label: "Men's Wear", data: deptDailySeries.map((d) => d.men || 0), color: DEPARTMENT_COLORS.men, fill: false },
                      { label: "Kids' Wear", data: deptDailySeries.map((d) => d.kids ?? ((d.boys || 0) + (d.girls || 0) + (d.baby || 0))), color: DEPARTMENT_COLORS.kids, fill: false },
                    ]}
                  />
                ) : trendMode === 'daily' ? (
                  <TrendLineChart
                    labels={trendLabels}
                    yLabel="Qualified Sessions"
                    height={235}
                    priorLabels={prevDailyLabels}
                    onPointClick={() => navigate('/analytics/sessions')}
                    datasets={[
                      { label: 'Current Period', data: trendValues, color: ANALYTICS_COLORS.primary, fill: true },
                      ...(hasPreviousComparison
                        ? [{ label: 'Prior Period', data: prevDailyValues, color: ANALYTICS_COLORS.neutral, dashed: true }]
                        : []),
                    ]}
                  />
                ) : (
                  <VerticalBarChart
                    labels={trendLabels}
                    yLabel="Qualified Sessions"
                    height={235}
                    onBarClick={() => navigate('/analytics/sessions')}
                    datasets={[{ label: `${trendMode} Sessions`, data: trendValues, colors: getDistinctSeriesColors(trendLabels) }]}
                  />
                )}
              </ChartCard>

              {/* 4. Top Five Product Ranking & 5. Engagement Distribution */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                <Card
                  className="xl:col-span-7 flex flex-col"
                  title="Top Five Product Ranking"
                  subtitle="Leading interacted SKUs with collection, session volume, and average duration"
                  action={
                    <Button variant="ghost" size="sm" onClick={() => navigate('/analytics/preferences')}>
                      All Products <ExternalLink className="w-3.5 h-3.5" />
                    </Button>
                  }
                >
                  {topFiveProducts.length === 0 ? (
                    <EmptyState compact title="No ranked products" description="No product interactions matched this scope." />
                  ) : (
                    <div className="divide-y divide-[#F1F5F9]">
                      {topFiveProducts.map((p) => {
                        const pct = Math.round(((p.sessions || 0) / maxTopProductSessions) * 100);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setSelectedDressId(p.id)}
                            className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[#EFF6FF]/65 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <span className="text-[12px] font-mono font-semibold text-[#64748B] w-5 shrink-0">#{p.rank}</span>
                              {p.image_url ? (
                                <img
                                  src={p.image_url}
                                  alt={p.name}
                                  loading="lazy"
                                  className="w-10 h-10 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                                  <Shirt className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[13px] font-semibold text-[#172033] truncate">{p.name}</span>
                                  <StatusBadge
                                    status={p.department === 'men' || p.department === 'boys' ? 'info' : 'success'}
                                    label={DEPARTMENT_SHORT_LABELS[p.department] || p.department}
                                  />
                                </div>
                                <div className="mt-1.5 flex items-center gap-2">
                                  <div className="h-1.5 flex-1 rounded-full bg-[#F1F5F9] overflow-hidden">
                                    <div className="h-full rounded-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                                  </div>
                                  <span className="text-[11px] font-mono text-[#94A3B8] shrink-0">{p.sku}</span>
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0 pl-2">
                              <div className="text-[13px] font-semibold text-[#2563EB] tabular-nums">{p.sessions} sessions</div>
                              <div className="text-[11px] text-[#64748B] tabular-nums">{p.avg_duration_sec ?? 0}s avg</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Card>

                <ChartCard
                  className="xl:col-span-5"
                  title="Engagement Distribution"
                  subtitle={
                    donutMode === 'engagement'
                      ? `Short (0–${data.rules.shortMaxSec}s), Medium (${data.rules.shortMaxSec + 1}–${data.rules.mediumMaxSec}s), Long (>${data.rules.mediumMaxSec}s)`
                      : donutMode === 'departments'
                        ? "Session share across Men's, Women's & Kids' Wear"
                        : 'Session share across leading fashion categories'
                  }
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
                          className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${donutMode === opt.key ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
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
                    height={235}
                    onSliceClick={(idx) => {
                      const item = donutItems[idx];
                      if (donutMode === 'departments' && item?.department) {
                        toggleCrossFilter({
                          dimension: 'department',
                          value: item.department,
                          label: item.label,
                          sourceChart: 'exec-dept-donut',
                        });
                      } else if (donutMode === 'categories' && item?.category_id) {
                        toggleCrossFilter({
                          dimension: 'categoryId',
                          value: String(item.category_id),
                          label: item.label,
                          sourceChart: 'exec-cat-donut',
                        });
                      } else if (donutMode === 'engagement') {
                        navigate('/analytics/product-engagement');
                      }
                    }}
                  />
                </ChartCard>
              </div>

              {/* 6. Store Zone Performance & 7. Peak Interaction Hours */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">
                <ChartCard
                  title="Store Zone Performance"
                  subtitle="Top 5 zones measured in Qualified Interaction Sessions — click a bar to inspect"
                  exportLabels={topFiveZones.map((z) => z.name)}
                  exportDatasets={[{ label: 'Qualified Interaction Sessions', data: topFiveZones.map((z) => z.sessions) }]}
                  onViewDetails={() => navigate('/ai-intelligence?tab=zones')}
                >
                  <HorizontalBarChart
                    labels={topFiveZones.map((z) => z.name)}
                    values={topFiveZones.map((z) => z.sessions)}
                    label="Qualified Interaction Sessions"
                    multiColor
                    colors={getZoneBarColors(topFiveZones.map((z) => z.name))}
                    highlightedIndices={
                      crossFilter.dimension === 'zoneId' && crossFilter.mode === 'highlight'
                        ? new Set(topFiveZones.map((z, i) => (crossFilter.values.includes(String(z.id)) ? i : -1)).filter((i) => i >= 0))
                        : null
                    }
                    height={240}
                    onBarClick={(idx) => {
                      const z = topFiveZones[idx];
                      if (z) {
                        toggleCrossFilter({
                          dimension: 'zoneId',
                          value: String(z.id),
                          label: z.name,
                          sourceChart: 'exec-zone-bar',
                        });
                      }
                    }}
                  />
                </ChartCard>

                <ChartCard
                  title={`Peak Interaction Hours (${tzLabel})`}
                  subtitle={
                    peakHourEntry?.sessions > 0
                      ? `Busiest hour at ${peakHourEntry.label} local time (${peakHourEntry.sessions} sessions)`
                      : `Hourly activity in store configured timezone (${tzLabel})`
                  }
                  exportLabels={peakHours.map((h) => h.label)}
                  exportDatasets={[{ label: 'Qualified Sessions', data: peakHours.map((h) => h.sessions) }]}
                  onViewDetails={() => navigate('/ai-intelligence')}
                >
                  <div className="space-y-3">
                    <VerticalBarChart
                      labels={peakHours.map((h) => h.label)}
                      yLabel="Qualified Sessions"
                      height={180}
                      datasets={[
                        {
                          label: 'Hourly Sessions',
                          data: peakHours.map((h) => h.sessions),
                          colors: peakHours.map((h) => HOUR_DAYPART_COLOR(h.hour)),
                        },
                      ]}
                    />
                    <div className="grid grid-cols-3 gap-2.5 pt-1 border-t border-[#F1F5F9]">
                      {(data.charts.dayparts || []).map((dp) => (
                        <div key={dp.label} className="px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block truncate">{dp.label}</span>
                          <span className="text-[13px] font-semibold text-[#172033] tabular-nums">{dp.sessions}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </ChartCard>
              </div>
            </>
          )}

          {/* 8. RFID Infrastructure Monitoring (Physical vs Simulated) & Recent RFID Events */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <Card
              className="xl:col-span-7"
              title="Recent RFID Events"
              subtitle="Searchable, filterable event stream with validation status and payload inspection"
              action={
                <Button variant="ghost" size="sm" onClick={() => navigate('/rfid/zx-oh')}>
                  Live Monitor <ExternalLink className="w-3.5 h-3.5" />
                </Button>
              }
            >
              {/* Search & Filter Toolbar */}
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="text"
                    value={eventSearch}
                    onChange={(e) => { setEventSearch(e.target.value); setEventPage(1); }}
                    placeholder="Search product, EPC, reader, or zone..."
                    className="w-full h-8 pl-8 pr-3 text-[12px] bg-[#F4F7FB] border border-[#E2E8F0] rounded-lg text-[#14233B] focus:outline-none focus:border-[#245CE2]"
                  />
                </div>
                <select
                  aria-label="Filter events by source"
                  value={eventSourceFilter}
                  onChange={(e) => { setEventSourceFilter(e.target.value); setEventPage(1); }}
                  className="h-8 px-2.5 text-[12px] bg-white border border-[#E2E8F0] rounded-lg text-[#14233B]"
                >
                  <option value="all">All Sources</option>
                  <option value="physical">Physical Hardware</option>
                  <option value="simulated">Simulated</option>
                </select>
                <select
                  aria-label="Filter events by validation status"
                  value={eventStatusFilter}
                  onChange={(e) => { setEventStatusFilter(e.target.value); setEventPage(1); }}
                  className="h-8 px-2.5 text-[12px] bg-white border border-[#E2E8F0] rounded-lg text-[#14233B]"
                >
                  <option value="all">All Statuses</option>
                  <option value="processed">Processed</option>
                  <option value="duplicate">Duplicate</option>
                  <option value="ignored">Ignored</option>
                  <option value="error">Error</option>
                </select>
              </div>

              {pagedEvents.length === 0 ? (
                <EmptyState compact title="No matching RFID events" description="Adjust your search or source/status filters to inspect events." />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12px]">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                          <th className="py-2 pr-3 font-semibold">Timestamp</th>
                          <th className="py-2 pr-3 font-semibold">Product / EPC</th>
                          <th className="py-2 pr-3 font-semibold">Reader / Zone</th>
                          <th className="py-2 pr-3 font-semibold">Type</th>
                          <th className="py-2 pr-3 font-semibold">Source</th>
                          <th className="py-2 font-semibold text-right">Validation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {pagedEvents.map((ev) => (
                          <tr
                            key={ev.id}
                            onClick={() => setInspectedEvent(ev)}
                            className="hover:bg-[#EFF6FF]/60 cursor-pointer transition-colors"
                          >
                            <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                              {ev.event_timestamp?.slice(0, 19).replace('T', ' ')}
                            </td>
                            <td className="py-2 pr-3 min-w-0">
                              <div className="font-medium text-[#14233B] truncate max-w-[180px]">{ev.product_name || ev.tag_epc}</div>
                              <div className="text-[11px] font-mono text-[#94A3B8]">{ev.tag_epc}</div>
                            </td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              <div className="font-mono text-[11px] text-[#14233B]">{ev.reader_code}</div>
                              <div className="text-[11px] text-[#64748B]">{ev.zone_code ? `${ev.zone_code} — ${ev.zone_name}` : ev.zone_name || '—'}</div>
                            </td>
                            <td className="py-2 pr-3 text-[11.5px] text-[#475569] capitalize whitespace-nowrap">
                              {(ev.event_type || 'read').replace(/_/g, ' ')}
                            </td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              <StatusBadge
                                status={ev.is_simulated ? 'simulated' : 'online'}
                                label={ev.is_simulated ? 'Simulated' : 'Physical'}
                              />
                            </td>
                            <td className="py-2 text-right whitespace-nowrap">
                              <StatusBadge
                                status={ev.status === 'processed' ? 'online' : ev.status === 'error' ? 'offline' : 'warning'}
                                label={ev.status || 'processed'}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination */}
                  <div className="mt-3 pt-2.5 border-t border-[#F1F5F9] flex items-center justify-between text-[11.5px] text-[#64748B]">
                    <span>
                      Showing {(safeEventPage - 1) * eventsPerPage + 1}–{Math.min(safeEventPage * eventsPerPage, filteredEvents.length)} of {filteredEvents.length} events (click row to inspect)
                    </span>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeEventPage <= 1}
                        onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                        className="p-1 rounded border border-[#E2E8F0] disabled:opacity-40 hover:bg-[#F4F7FB] cursor-pointer"
                        aria-label="Previous events page"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2 font-mono">{safeEventPage}/{totalEventPages}</span>
                      <button
                        type="button"
                        disabled={safeEventPage >= totalEventPages}
                        onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
                        className="p-1 rounded border border-[#E2E8F0] disabled:opacity-40 hover:bg-[#F4F7FB] cursor-pointer"
                        aria-label="Next events page"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </Card>

            <Card
              className="xl:col-span-5"
              title="RFID Infrastructure Monitoring"
              subtitle={`${physicalReaders.length} physical hardware • ${simulatedReaders.length} simulated readers`}
              action={
                <Button variant="secondary" size="sm" onClick={() => navigate('/rfid')}>
                  RFID Devices <ExternalLink className="w-3.5 h-3.5" />
                </Button>
              }
            >
              {readerAlerts.length > 0 && (
                <div className="mb-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[#B45309] text-[11.5px] flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{readerAlerts.length} reader alert{readerAlerts.length > 1 ? 's' : ''} (offline, warning, or missed reads detected)</span>
                </div>
              )}

              <div className="space-y-4">
                {/* Physical Readers */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#14233B]">Physical Hardware</span>
                    <StatusBadge status="online" label={`${physicalReaders.length} Configured`} />
                  </div>
                  {physicalReaders.length === 0 ? (
                    <p className="text-[12px] text-[#64748B]">No physical readers active.</p>
                  ) : (
                    <div className="divide-y divide-[#F1F5F9]">
                      {physicalReaders.map((r) => (
                        <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[#14233B] truncate">{r.name}</div>
                            <div className="text-[11px] text-[#64748B] truncate">
                              <span className="font-mono">{r.reader_code}</span> • {r.epc_read_volume ?? 0} EPCs • {r.missed_reads ?? 0} missed • {r.duplicate_reads ?? 0} dup
                              {r.avg_rssi !== null && r.avg_rssi !== undefined ? ` • ${r.avg_rssi} dBm` : ''}
                            </div>
                          </div>
                          <StatusBadge status={r.status} label={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Simulated Readers (strictly separated) */}
                <div className="pt-3 border-t border-[#E2E8F0]">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">Simulated Readers (Virtual)</span>
                    <StatusBadge status="simulated" label={`${simulatedReaders.length} Virtual`} />
                  </div>
                  {simulatedReaders.length === 0 ? (
                    <p className="text-[12px] text-[#64748B]">No simulated readers active.</p>
                  ) : (
                    <div className="divide-y divide-[#F1F5F9]">
                      {simulatedReaders.slice(0, 4).map((r) => (
                        <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[#14233B] truncate">{r.name}</div>
                            <div className="text-[11px] text-[#64748B] truncate">
                              <span className="font-mono">{r.reader_code}</span> • {r.epc_read_volume ?? 0} EPCs • {r.missed_reads ?? 0} missed • {r.duplicate_reads ?? 0} dup
                            </div>
                          </div>
                          <StatusBadge status="simulated" label="simulated" />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Event Inspection Modal */}
      {inspectedEvent && (
        <div
          className="fixed inset-0 z-50 bg-[#14233B]/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="RFID Event Inspection"
          onClick={() => setInspectedEvent(null)}
        >
          <div
            className="bg-white rounded-2xl border border-[#E2E8F0] shadow-xl max-w-lg w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] pb-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#245CE2]">RFID Event Inspection</div>
                <h3 className="text-[16px] font-bold text-[#14233B] mt-0.5">{inspectedEvent.product_name || inspectedEvent.tag_epc}</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedEvent(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F4F7FB]"
                aria-label="Close event inspection"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-[#F1F5F9] text-[12.5px]">
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Event UID</span><span className="font-mono text-[#14233B]">{inspectedEvent.event_uid || inspectedEvent.id}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Timestamp</span><span className="font-mono text-[#14233B]">{inspectedEvent.event_timestamp}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">EPC / Tag ID</span><span className="font-mono text-[#14233B]">{inspectedEvent.tag_epc}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">SKU</span><span className="font-mono text-[#14233B]">{inspectedEvent.product_sku || '—'}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Reader</span><span className="font-mono text-[#14233B]">{inspectedEvent.reader_code}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Zone</span><span className="text-[#14233B]">{inspectedEvent.zone_code ? `${inspectedEvent.zone_code} — ${inspectedEvent.zone_name}` : inspectedEvent.zone_name || '—'}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Event Type</span><span className="capitalize text-[#14233B]">{(inspectedEvent.event_type || 'read').replace(/_/g, ' ')}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Signal (RSSI)</span><span className="font-mono text-[#14233B]">{inspectedEvent.rssi !== null && inspectedEvent.rssi !== undefined ? `${inspectedEvent.rssi} dBm` : 'N/A'}</span></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Source</span><StatusBadge status={inspectedEvent.is_simulated ? 'simulated' : 'online'} label={inspectedEvent.is_simulated ? 'SIMULATED' : 'PHYSICAL'} /></div>
              <div className="py-2 flex justify-between"><span className="text-[#64748B]">Validation Status</span><StatusBadge status={inspectedEvent.status === 'processed' ? 'online' : 'warning'} label={inspectedEvent.status || 'processed'} /></div>
            </div>
          </div>
        </div>
      )}

      <DressDetailDrawer productId={selectedDressId} onClose={() => setSelectedDressId(null)} />
    </div>
  );
}
