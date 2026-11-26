import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Clock,
  Download,
  FileSpreadsheet,
  Info,
  Layers,
  MapPin,
  Radar,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  DataTable,
  ErrorState,
  KpiCard,
  Modal,
  PageHeader,
  SectionTabs,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import {
  CHART_PALETTE,
  ChartCard,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const ZONE_TONE = (ratio) => {
  if (ratio >= 0.75) return 'bg-[#1E40AF] text-white border-[#1E40AF]';
  if (ratio >= 0.45) return 'bg-[#2563EB] text-white border-[#2563EB]';
  if (ratio >= 0.2) return 'bg-[#DBEAFE] text-[#172033] border-[#93C5FD]';
  return 'bg-[#F8FAFC] text-[#172033] border-[#E2E8F0]';
};

export default function OverheadRfidIntelligencePage() {
  const { hasPermission } = useAuth();
  const { filters: globalFilters, updateFilter: updateGlobalFilter, resetFilters: resetGlobalFilters } = useFilters();
  const toast = useToast();

  const [localFilters, setLocalFilters] = useState({
    zoneId: '',
    readerId: '',
    movementType: '',
  });

  const filters = {
    datePreset: globalFilters.datePreset || '30d',
    startDate: globalFilters.startDate || '',
    endDate: globalFilters.endDate || '',
    storeId: globalFilters.storeId || '',
    department: globalFilters.department || '',
    categoryId: globalFilters.categoryId || '',
    dataSource: globalFilters.dataSource || 'all',
    ...localFilters,
  };

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [exportReportType, setExportReportType] = useState('overhead_zone_activity');
  const [exporting, setExporting] = useState('');
  const [defsOpen, setDefsOpen] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/api/analytics/overhead${buildQuery(filters)}`);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [
    filters.datePreset,
    filters.startDate,
    filters.endDate,
    filters.storeId,
    filters.department,
    filters.categoryId,
    filters.dataSource,
    filters.zoneId,
    filters.readerId,
    filters.movementType,
  ]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  function updateFilter(patch) {
    const sharedKeys = ['datePreset', 'startDate', 'endDate', 'storeId', 'department', 'categoryId', 'dataSource'];
    const sharedPatch = {};
    const localPatch = {};
    for (const [k, v] of Object.entries(patch)) {
      if (sharedKeys.includes(k)) sharedPatch[k] = v;
      else localPatch[k] = v;
    }
    if (Object.keys(sharedPatch).length > 0) {
      updateGlobalFilter(sharedPatch);
    }
    setLocalFilters((prev) => {
      const next = { ...prev, ...localPatch };
      if (patch.storeId !== undefined && patch.storeId !== globalFilters.storeId) {
        next.zoneId = '';
        next.readerId = '';
      }
      return next;
    });
  }

  function resetFilters() {
    resetGlobalFilters();
    setLocalFilters({ zoneId: '', readerId: '', movementType: '' });
  }

  async function handleSimulationAction(actionPayload) {
    setSimBusy(true);
    try {
      const res = await apiRequest('/api/analytics/overhead/simulation', {
        method: 'POST',
        body: actionPayload,
      });
      if (res.enabled === false) {
        toast.info('Overhead simulation disabled', 'Mock SkaniXa ZX-OH detections cleared.');
      } else if (res.emitted) {
        toast.success('Simulated reads added', `Generated ${res.emitted} SkaniXa ZX-OH overhead events.`);
      } else {
        toast.success('Simulation active', 'Deterministic i-TEK SkaniXa ZX-OH mock telemetry is active.');
      }
      await loadData(true);
    } catch (err) {
      toast.error('Simulation action failed', err.message);
    } finally {
      setSimBusy(false);
    }
  }

  async function handleExport(format) {
    setExporting(format);
    try {
      const res = await apiRequest('/api/reports/export', {
        method: 'POST',
        body: { reportType: exportReportType, format, filters },
        rawResponse: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${exportReportType}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Overhead report exported', `${exportReportType}.${format} downloaded.`);
    } catch (err) {
      toast.error('Export failed', err.message);
    } finally {
      setExporting('');
    }
  }

  const simActive = Boolean(data?.dataNotice?.containsSimulatedData);
  const simEnabled = Boolean(data?.dataNotice?.simulationEnabled);
  const zonesList = data?.filtersMeta?.zones || [];
  const categoriesList = (data?.filtersMeta?.categories || []).filter(
    (c) => !filters.department || c.department === filters.department
  );
  const readersList = data?.filtersMeta?.readers || [];
  const kpiIcons = {
    total_detections: Radio,
    unique_products: Layers,
    active_zones: MapPin,
    avg_dwell_time: Clock,
  };

  // Build hourly heatmap matrix map
  const matrixMap = new Map();
  let maxHeatCell = 1;
  (data?.zonePerformance?.timeMatrix || []).forEach((c) => {
    matrixMap.set(`${c.dow}-${c.hour}`, c.detections);
    if (c.detections > maxHeatCell) maxHeatCell = c.detections;
  });

  const zoneComparison = data?.zonePerformance?.comparison || [];
  const fittingSummary = data?.fittingRoom?.summary || {};
  const fittingTrend = data?.fittingRoom?.trend || [];
  const movementTrend = data?.movement?.trend || [];
  const deptActivity = data?.movement?.departmentActivity || [];
  const catActivity = data?.movement?.categoryActivity || [];
  const transitionMatrix = data?.movement?.transitionMatrix || [];
  const topMovedProducts = data?.movement?.topProducts || [];

  const selectCls =
    'h-9 px-3 text-[12.5px] font-medium bg-white hover:bg-[#EFF6FF] hover:border-[#2563EB] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer';

  const advancedCount = [
    filters.readerId,
    filters.movementType,
    filters.dataSource !== 'all' ? filters.dataSource : '',
  ].filter(Boolean).length;

  return (
    <div className="space-y-6">
      <SectionTabs section="store_analytics" />
      {/* Header & Top Controls */}
      <PageHeader
        title="Overhead RFID Intelligence"
        subtitle="Monitor product movement, zone activity, fitting-room interactions and RFID detection patterns across retail spaces."
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
              <Radar className="w-3 h-3" aria-hidden="true" />
              i-TEK SkaniXa ZX-OH
            </span>
            {simActive && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-[#B45309] border border-amber-200">
                SIMULATED DATA
              </span>
            )}
          </div>
        }
        actions={
          <>
            <div className="inline-flex h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]">
              {[
                { val: '', label: 'All Fashion' },
                { val: 'men', label: "Men's Wear" },
                { val: 'women', label: "Women's Wear" },
              ].map((opt) => (
                <button
                  key={opt.val || 'all'}
                  type="button"
                  onClick={() => updateFilter({ department: opt.val })}
                  className={`px-2.5 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    filters.department === opt.val
                      ? 'bg-[#2563EB] text-white shadow-xs font-semibold'
                      : 'text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Overhead RFID date range"
              value={filters.datePreset}
              onChange={(e) => updateFilter({ datePreset: e.target.value })}
              className={selectCls}
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="this_month">This Month</option>
              <option value="custom">Custom Range</option>
            </select>

            <select
              aria-label="Filter by boutique"
              value={filters.storeId}
              onChange={(e) => updateFilter({ storeId: e.target.value })}
              className={selectCls}
            >
              <option value="">All Boutiques</option>
              {(data?.filtersMeta?.stores || []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <Button variant="secondary" size="sm" icon={RefreshCw} loading={refreshing} onClick={() => loadData(true)}>
              Refresh
            </Button>

            {hasPermission('reports.export') && (
              <div className="inline-flex items-center gap-1.5">
                <select
                  aria-label="Overhead export dataset"
                  value={exportReportType}
                  onChange={(e) => setExportReportType(e.target.value)}
                  className={selectCls}
                >
                  <option value="overhead_zone_activity">Export: Zone Activity</option>
                  <option value="overhead_product_movement">Export: Product Movement</option>
                  <option value="overhead_fitting_room">Export: Fitting Room</option>
                  <option value="overhead_detection_summary">Export: Reader Summary</option>
                </select>
                <Button variant="secondary" size="sm" icon={FileSpreadsheet} loading={exporting === 'xlsx'} onClick={() => handleExport('xlsx')}>
                  Excel
                </Button>
                <Button variant="primary" size="sm" icon={Download} loading={exporting === 'csv'} onClick={() => handleExport('csv')}>
                  CSV
                </Button>
              </div>
            )}
          </>
        }
      />

      {/* Minimal Filters Bar (Zone, Category + Expandable Advanced Filters) */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {filters.datePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Start date"
                  value={filters.startDate}
                  onChange={(e) => updateFilter({ startDate: e.target.value })}
                  className="h-8 px-2 text-[12px] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC]"
                />
                <span className="text-[12px] text-[#94A3B8]">to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={filters.endDate}
                  onChange={(e) => updateFilter({ endDate: e.target.value })}
                  className="h-8 px-2 text-[12px] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC]"
                />
              </div>
            )}

            <select
              aria-label="Filter by zone"
              value={filters.zoneId}
              onChange={(e) => updateFilter({ zoneId: e.target.value })}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
            >
              <option value="">All Zones (8 Configured)</option>
              {zonesList.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.store_name ? `${z.name} (${z.store_name.split(' ')[0]})` : z.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by category"
              value={filters.categoryId}
              onChange={(e) => updateFilter({ categoryId: e.target.value })}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
            >
              <option value="">All Categories</option>
              {categoriesList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.department === 'men' ? "Men's" : "Women's"} • {c.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className={`h-8 px-3 rounded-lg text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                advancedOpen || advancedCount > 0
                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Advanced Filters</span>
              {advancedCount > 0 && (
                <span className="px-1.5 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold">
                  {advancedCount}
                </span>
              )}
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" icon={Info} onClick={() => setDefsOpen(true)}>
              Metric Definitions
            </Button>
            {(filters.department || filters.zoneId || filters.categoryId || filters.storeId || advancedCount > 0 || filters.datePreset !== '30d') && (
              <Button variant="ghost" size="sm" icon={RotateCcw} onClick={resetFilters}>
                Reset
              </Button>
            )}
          </div>
        </div>

        {advancedOpen && (
          <div className="pt-2.5 border-t border-[#F1F5F9] flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by overhead reader"
              value={filters.readerId}
              onChange={(e) => updateFilter({ readerId: e.target.value })}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
            >
              <option value="">All SkaniXa ZX-OH Readers</option>
              {readersList.map((r) => (
                <option key={r.id} value={r.id}>{r.reader_code} — {r.primary_zone_name || r.name}</option>
              ))}
            </select>
            <select
              aria-label="Filter by movement type"
              value={filters.movementType}
              onChange={(e) => updateFilter({ movementType: e.target.value })}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
            >
              <option value="">All Movement Events</option>
              <option value="presence">Zone Presence</option>
              <option value="entry">Zone Entry (Fitting Room)</option>
              <option value="exit">Zone Exit</option>
              <option value="return_to_display">Returned to Display</option>
              <option value="transfer">Cross-Zone Transfer</option>
            </select>
            <select
              aria-label="Filter by data source"
              value={filters.dataSource}
              onChange={(e) => updateFilter({ dataSource: e.target.value })}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
            >
              <option value="all">Source: All Detections</option>
              <option value="simulated">Simulated Mock Telemetry Only</option>
              <option value="live">Live Hardware Only</option>
            </select>
          </div>
        )}
      </div>

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadData(false)} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* Simulated Telemetry Banner & Simulation Controls */}
          <div
            className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px] ${
              simActive
                ? 'bg-amber-50/70 border-amber-200 text-[#172033]'
                : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#172033]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <ShieldAlert className={`w-4 h-4 shrink-0 mt-0.5 ${simActive ? 'text-[#D97706]' : 'text-[#2563EB]'}`} />
              <p className="leading-snug">
                <strong>{simActive ? 'SIMULATED DATA ACTIVE:' : 'LIVE HARDWARE MODE:'}</strong>{' '}
                {simActive
                  ? `Showing ${data.dataNotice.simulatedDetectionsCount.toLocaleString()} simulated i-TEK SkaniXa ZX-OH overhead reads alongside ${data.dataNotice.liveDetectionsCount.toLocaleString()} live hardware reads.`
                  : `Showing ${data.dataNotice.liveDetectionsCount.toLocaleString()} live hardware overhead detections (mock telemetry is disabled).`}{' '}
                {data.hardwareReference.positioningDisclaimer}
              </p>
            </div>
            {hasPermission('rfid.ingest') && (
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Zap}
                  loading={simBusy}
                  onClick={() => handleSimulationAction({ enabled: true, action: 'emit', count: 12 })}
                >
                  Simulate Batch
                </Button>
                <Button
                  variant={simEnabled ? 'tertiary' : 'primary'}
                  size="sm"
                  loading={simBusy}
                  onClick={() => handleSimulationAction({ enabled: !simEnabled })}
                >
                  {simEnabled ? 'Disable Simulation' : 'Enable Simulation'}
                </Button>
              </div>
            )}
          </div>

          {/* PART 4: Strictly 4 Essential KPI Cards */}
          <section aria-label="Overhead RFID Essential KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {data.kpis.map((kpi) => {
              const Icon = kpiIcons[kpi.id] || Activity;
              return (
                <KpiCard
                  key={kpi.id}
                  title={kpi.title}
                  value={kpi.value}
                  subValue={kpi.subValue}
                  changePct={kpi.changePct}
                  unit={kpi.unit}
                  tooltip={kpi.definition}
                  icon={Icon}
                />
              );
            })}
          </section>

          {/* PART 5: Visual Retail Zone Overview (8 Zones Floorplan) */}
          <Card
            title="Retail Zone Overview (Illustrative Floor Plan)"
            subtitle="Click any zone tile to filter metrics below. Overhead ceiling readers detect zone presence and transitions rather than exact X/Y coordinates."
          >
            <div className="space-y-5">
              {Array.from(new Set(zonesList.map((z) => z.store_name))).map((storeName) => {
                const storeZones = zonesList.filter((z) => z.store_name === storeName);
                return (
                  <div key={storeName} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-[13px] font-semibold text-[#172033]">{storeName}</span>
                      <span className="text-[11px] text-[#64748B]">{storeZones.length} overhead zones</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {storeZones.map((z) => {
                        const isSelected = String(filters.zoneId) === String(z.id);
                        return (
                          <button
                            key={z.id}
                            type="button"
                            onClick={() => updateFilter({ zoneId: isSelected ? '' : String(z.id) })}
                            className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${ZONE_TONE(z.intensity_ratio)} ${
                              isSelected ? 'ring-2 ring-[#2563EB] ring-offset-2 shadow-sm' : 'hover:border-[#2563EB]/70'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-mono uppercase opacity-75">{z.code}</span>
                              <StatusBadge status={z.reader_status} label={z.reader_status} />
                            </div>
                            <div>
                              <div className="text-[13.5px] font-semibold leading-snug">{z.name}</div>
                              <div className="text-[11px] opacity-80 capitalize">{z.zone_type.replace('_', ' ')}</div>
                            </div>
                            <div className="pt-2 border-t border-current/15 grid grid-cols-3 gap-1 text-[11px]">
                              <div>
                                <span className="opacity-75 block">Reads</span>
                                <strong className="tabular-nums">{z.detection_count}</strong>
                              </div>
                              <div>
                                <span className="opacity-75 block">SKUs</span>
                                <strong className="tabular-nums">{z.unique_products}</strong>
                              </div>
                              <div>
                                <span className="opacity-75 block">Avg Dwell</span>
                                <strong className="tabular-nums">{z.avg_dwell_sec}s</strong>
                              </div>
                            </div>
                            <div className="text-[10px] opacity-75 truncate">
                              Last activity: {z.last_detected_at ? `${z.last_detected_at.slice(0, 16).replace('T', ' ')} UTC` : 'No recent reads'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* PART 6: Fitting Room Analytics */}
          <Card
            title="Fitting Room Analytics (Fitting Room 1 & Fitting Room 2)"
            subtitle={data.fittingRoom.note}
          >
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  ['Fitting Room Entries', fittingSummary.entries, 'text-[#2563EB]'],
                  ['Fitting Room Exits', fittingSummary.exits, 'text-[#172033]'],
                  ['Returned to Display', fittingSummary.returnedToDisplay, 'text-[#0D9488]'],
                  ['Avg Dwell Time', `${fittingSummary.avgDwellSec || 0}s`, 'text-[#172033]'],
                  ["Women's Activity", `${fittingSummary.womenEntries || 0} (${fittingSummary.womenAvgDwellSec || 0}s)`, 'text-[#1D4ED8]'],
                  ["Men's Activity", `${fittingSummary.menEntries || 0} (${fittingSummary.menAvgDwellSec || 0}s)`, 'text-[#0D9488]'],
                ].map(([lbl, val, cls]) => (
                  <div key={lbl} className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <span className="text-[11px] text-[#64748B] block">{lbl}</span>
                    <span className={`text-[17px] font-semibold tabular-nums mt-0.5 block ${cls}`}>{val}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7">
                  <ChartCard
                    title="Fitting Room Activity Trend"
                    subtitle="Product entries, exits, and returns to display across Fitting Room 1 & 2"
                    exportLabels={fittingTrend.map((d) => d.date)}
                    exportDatasets={[
                      { label: 'Entries', data: fittingTrend.map((d) => d.entries) },
                      { label: 'Exits', data: fittingTrend.map((d) => d.exits) },
                      { label: 'Returned to Display', data: fittingTrend.map((d) => d.returns) },
                    ]}
                  >
                    <TrendLineChart
                      labels={fittingTrend.map((d) => d.date)}
                      yLabel="Product Events"
                      height={250}
                      datasets={[
                        { label: 'Product Entries', data: fittingTrend.map((d) => d.entries), color: '#2563EB', fill: false },
                        { label: 'Product Exits', data: fittingTrend.map((d) => d.exits), color: '#0D9488', fill: false },
                        { label: 'Returned to Display', data: fittingTrend.map((d) => d.returns), color: '#F59E0B', fill: false },
                      ]}
                    />
                  </ChartCard>
                </div>

                <div className="xl:col-span-5">
                  <DataTable
                    enableColumnToggle={false}
                    rows={data.fittingRoom.topItems}
                    emptyTitle="No fitting-room movement recorded"
                    emptyDesc="Adjust filters or run simulation batch to inspect fitting-room zone frequency."
                    columns={[
                      {
                        key: 'name',
                        label: 'Frequently Detected Product',
                        render: (r) => (
                          <div>
                            <span className="font-medium text-[#172033] block truncate max-w-[190px]">{r.name}</span>
                            <span className="text-[11px] text-[#64748B]">{r.sku} • {r.department === 'men' ? "Men's" : "Women's"}</span>
                          </div>
                        ),
                      },
                      { key: 'trial_events', label: 'Zone Entries', align: 'right', render: (r) => <strong className="text-[#2563EB]">{r.trial_events}</strong> },
                      { key: 'avg_dwell_sec', label: 'Avg Dwell', align: 'right', render: (r) => `${r.avg_dwell_sec}s` },
                    ]}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* PART 7: Product Movement Analysis */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <ChartCard
              className="xl:col-span-7"
              title="Product Movement Trend"
              subtitle="Daily zone-to-zone garment transitions and returns to display areas"
              exportLabels={movementTrend.map((m) => m.date)}
              exportDatasets={[
                { label: 'Zone Transitions', data: movementTrend.map((m) => m.movements) },
                { label: 'Returns to Display', data: movementTrend.map((m) => m.returns) },
              ]}
            >
              <TrendLineChart
                labels={movementTrend.map((m) => m.date)}
                yLabel="Movement Events"
                height={265}
                datasets={[
                  { label: 'All Zone Transitions', data: movementTrend.map((m) => m.movements), color: '#2563EB', fill: true },
                  { label: 'Returned to Display', data: movementTrend.map((m) => m.returns), color: '#16A34A', fill: false },
                ]}
              />
            </ChartCard>

            <ChartCard
              className="xl:col-span-5"
              title="Men's vs Women's & Category Movement"
              subtitle="Top engaged categories and department activity distribution"
              exportLabels={catActivity.slice(0, 8).map((c) => `${c.department === 'men' ? "Men's" : "Women's"} ${c.category_name}`)}
              exportDatasets={[{ label: 'Movements', data: catActivity.slice(0, 8).map((c) => c.movements) }]}
            >
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {deptActivity.map((d) => (
                    <div key={d.department} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[12px]">
                      <span className="font-semibold text-[#172033] block">{d.label}</span>
                      <span className="text-[#2563EB] font-bold tabular-nums">{d.detections} reads</span>
                      <span className="text-[#64748B] ml-1.5">({d.movements} moves)</span>
                    </div>
                  ))}
                </div>
                <HorizontalBarChart
                  labels={catActivity.slice(0, 8).map((c) => `${c.department === 'men' ? "Men's" : "Women's"} ${c.category_name}`)}
                  values={catActivity.slice(0, 8).map((c) => c.detections)}
                  label="Detections"
                  colors={CHART_PALETTE}
                  multiColor
                  height={215}
                />
              </div>
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Card title="Zone-to-Zone Movement Matrix" subtitle="Qualifying product transitions between instrumented retail zones">
              <DataTable
                enableColumnToggle={false}
                rows={transitionMatrix}
                columns={[
                  { key: 'from_zone', label: 'Origin Zone', render: (m) => <span className="font-medium text-[#172033]">{m.from_zone}</span> },
                  { key: 'to_zone', label: 'Destination Zone', render: (m) => <span className="font-semibold text-[#2563EB]">{m.to_zone}</span> },
                  { key: 'transitions', label: 'Transitions', align: 'right', render: (m) => <strong className="tabular-nums">{m.transitions}</strong> },
                  { key: 'men_transitions', label: "Men's", align: 'right' },
                  { key: 'women_transitions', label: "Women's", align: 'right' },
                  { key: 'avg_dwell_sec', label: 'Avg Dwell', align: 'right', render: (m) => `${m.avg_dwell_sec}s` },
                ]}
              />
            </Card>

            <Card title="Top Moved & Interacted Products" subtitle="Tagged items with highest cross-zone movement frequency">
              <DataTable
                enableColumnToggle={false}
                rows={topMovedProducts}
                columns={[
                  {
                    key: 'name',
                    label: 'Product',
                    render: (p) => (
                      <div>
                        <span className="font-medium text-[#172033] block truncate max-w-[180px]">{p.name}</span>
                        <span className="text-[11px] text-[#64748B]">{p.sku} • {p.category_name}</span>
                      </div>
                    ),
                  },
                  {
                    key: 'department',
                    label: 'Dept',
                    render: (p) => <StatusBadge status={p.department === 'men' ? 'info' : 'success'} label={p.department === 'men' ? "Men's" : "Women's"} />,
                  },
                  { key: 'movements', label: 'Moves', align: 'right', render: (p) => <strong className="text-[#2563EB]">{p.movements}</strong> },
                  { key: 'fitting_visits', label: 'Fitting', align: 'right' },
                  { key: 'returns', label: 'Returns', align: 'right' },
                ]}
              />
            </Card>
          </div>

          {/* PART 8: Zone Performance & Hourly Heatmap */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <ChartCard
              className="xl:col-span-6"
              title="Zone Activity Comparison"
              subtitle="Sorted highest to lowest detection activity across zones"
              exportLabels={zoneComparison.map((z) => z.name)}
              exportDatasets={[
                { label: 'Detections', data: zoneComparison.map((z) => z.detection_count) },
                { label: 'Avg Dwell (s)', data: zoneComparison.map((z) => z.avg_dwell_sec) },
              ]}
            >
              <HorizontalBarChart
                labels={zoneComparison.map((z) => z.name)}
                values={zoneComparison.map((z) => z.detection_count)}
                label="RFID Detections"
                multiColor
                colors={['#2563EB', '#0D9488', '#4F46E5', '#F59E0B', '#0284C7', '#16A34A', '#EA580C', '#64748B']}
                height={275}
              />
            </ChartCard>

            <Card className="xl:col-span-6" title="Hourly Activity Heatmap (UTC)" subtitle="Day of week x Hour — highlights morning, afternoon, evening, and weekend peaks">
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr>
                      <th className="p-1.5 text-left text-[#64748B] font-medium">Day</th>
                      {Array.from({ length: 24 }, (_, h) => (
                        <th key={h} className="p-0.5 text-center text-[#94A3B8] font-mono font-normal">
                          {String(h).padStart(2, '0')}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {DAYS.map((dayName, dow) => (
                      <tr key={dayName}>
                        <td className="p-1.5 font-medium text-[#172033]">{dayName}</td>
                        {Array.from({ length: 24 }, (_, hr) => {
                          const val = matrixMap.get(`${dow}-${hr}`) || 0;
                          const alpha = val === 0 ? 0.04 : 0.14 + (val / maxHeatCell) * 0.86;
                          return (
                            <td
                              key={hr}
                              title={`${dayName} ${String(hr).padStart(2, '0')}:00 UTC — ${val} overhead detections`}
                              className="p-1 text-center font-mono border border-white rounded"
                              style={{
                                backgroundColor: `rgba(37, 99, 235, ${alpha.toFixed(2)})`,
                                color: alpha > 0.52 ? '#FFFFFF' : '#172033',
                              }}
                            >
                              {val > 0 ? val : ''}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <Card title="SkaniXa ZX-OH Overhead Reader Performance" subtitle="Hardware health, beam coverage, and detection volume per ceiling reader">
            <DataTable
              enableColumnToggle={false}
              rows={data.zonePerformance.readerPerformance}
              columns={[
                { key: 'reader_code', label: 'Reader Code', render: (r) => <span className="font-mono text-[12px] font-semibold text-[#2563EB]">{r.reader_code}</span> },
                { key: 'model', label: 'Hardware Model', render: (r) => <span className="text-[12px] text-[#172033]">{r.model}</span> },
                { key: 'store_name', label: 'Boutique' },
                { key: 'primary_zone_name', label: 'Primary Zone', render: (r) => r.primary_zone_name || '-' },
                { key: 'antenna_beams', label: 'Beams', align: 'right' },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                { key: 'detections', label: 'Detections', align: 'right', render: (r) => <strong className="tabular-nums">{r.detections}</strong> },
                { key: 'unique_products', label: 'Unique SKUs', align: 'right' },
                { key: 'avg_dwell_sec', label: 'Avg Dwell', align: 'right', render: (r) => `${r.avg_dwell_sec}s` },
              ]}
            />
          </Card>
        </div>
      )}

      {/* Analytical Definitions Modal */}
      <Modal
        open={defsOpen}
        onClose={() => setDefsOpen(false)}
        title="Overhead RFID Analytical Definitions"
        subtitle="Standardized methodology for i-TEK SkaniXa ZX-OH metrics"
      >
        <div className="space-y-3 text-[13px]">
          {(data?.definitions || []).map((d) => (
            <div key={d.term} className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <div className="font-semibold text-[#172033]">{d.term}</div>
              <p className="text-[12px] text-[#64748B] mt-0.5 leading-relaxed">{d.definition}</p>
            </div>
          ))}
          <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-[12px] text-[#172033]">
            Repeated overhead tag reads are sessionized per zone so consecutive pings are not inflated as separate shopper visits. No individual shopper identities or unverified POS conversions are inferred.
          </div>
        </div>
      </Modal>
    </div>
  );
}
