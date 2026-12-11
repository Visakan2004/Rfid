import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  ChevronDown,
  Clock,
  Info,
  Layers,
  MapPin,
  Navigation,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  Tag,
  X,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  Button,
  Card,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';
import { ANALYTICS_COLORS, ChartCard, getDistinctSeriesColors, getZoneBarColors, HorizontalBarChart, TrendLineChart, VerticalBarChart } from '../components/Charts.jsx';

const SELECT_CLS =
  'h-8 max-w-full min-w-0 px-2.5 text-[12px] font-medium bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 transition-colors cursor-pointer truncate';

const DATE_PRESET_LABELS = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
  '90d': 'Last 90 Days',
  this_month: 'This Month',
  previous_month: 'Previous Month',
  custom: 'Custom Range',
};

function paginateRows(rows, page, pageSize) {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    slice: rows.slice(start, start + pageSize),
    pagination: { page: safePage, pageSize, total, totalPages },
  };
}

function OverviewKpiTile({ title, value, unit, context, icon: Icon }) {
  const formatted =
    value === null || value === undefined
      ? 'N/A'
      : typeof value === 'number'
        ? value.toLocaleString()
        : value;

  return (
    <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 flex flex-col justify-between min-w-0">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11.5px] font-medium text-[#64748B] leading-tight" title={title}>
          {title}
        </span>
        {Icon && (
          <span className="w-7 h-7 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-baseline gap-1 min-w-0">
        <span className="text-[24px] font-bold tracking-[-0.02em] text-[#172033] leading-none tabular-nums truncate">
          {formatted}
        </span>
        {unit && <span className="text-[12px] font-medium text-[#64748B] shrink-0">{unit}</span>}
      </div>
      <p className="mt-2 text-[11px] text-[#64748B] truncate" title={context}>
        {context}
      </p>
    </div>
  );
}

function StoreOverviewToolbar({
  filters,
  updateFilter,
  resetFilters,
  catalog,
  zonesCount,
  readersCount,
}) {
  const [moreOpen, setMoreOpen] = useState(false);

  const scopedZones = useMemo(() => catalog.zones || [], [catalog.zones]);

  const scopedReaders = useMemo(() => catalog.readers || [], [catalog.readers]);

  const scopedCategories = useMemo(
    () =>
      filters.department
        ? (catalog.categories || []).filter((c) => c.department === filters.department)
        : (catalog.categories || []),
    [catalog.categories, filters.department]
  );

  const advancedCount = [
    filters.department,
    filters.categoryId,
    filters.dressType,
    filters.dressSize,
    filters.dressColor,
    filters.datePreset === 'custom' ? filters.startDate || filters.endDate : '',
  ].filter(Boolean).length;

  const hasActiveFilters =
    filters.datePreset !== '30d' ||
    Boolean(filters.storeId) ||
    Boolean(filters.zoneId) ||
    Boolean(filters.readerId) ||
    filters.dataSource !== 'all' ||
    advancedCount > 0;

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center gap-2 w-full lg:w-auto flex-1 min-w-0">
          <select
            aria-label="Data source selector"
            value={filters.dataSource}
            onChange={(e) => updateFilter({ dataSource: e.target.value })}
            className={SELECT_CLS}
          >
            <option value="all">Source: All Telemetry</option>
            <option value="simulated">Source: Simulated RFID</option>
            <option value="live">Source: Physical Hardware</option>
          </select>

          <select
            aria-label="Zone selector"
            value={filters.zoneId}
            onChange={(e) => updateFilter({ zoneId: e.target.value })}
            className={SELECT_CLS}
          >
            <option value="">All Zones ({scopedZones.length || zonesCount})</option>
            {scopedZones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.code} · {z.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Reader selector"
            value={filters.readerId}
            onChange={(e) => updateFilter({ readerId: e.target.value })}
            className={SELECT_CLS}
          >
            <option value="">All Readers ({scopedReaders.length || readersCount})</option>
            {scopedReaders.map((r) => (
              <option key={r.id} value={r.id}>
                {r.reader_code} · {r.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            className={`h-8 px-3 rounded-lg text-[12px] font-medium border inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              moreOpen || advancedCount > 0
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>More Filters</span>
            {advancedCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold">
                {advancedCount}
              </span>
            )}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear filters</span>
          </button>
        )}
      </div>

      {(moreOpen || filters.datePreset === 'custom') && (
        <div className="mt-2.5 pt-2.5 border-t border-[#F1F5F9] flex flex-wrap items-center gap-2">
          {filters.datePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                aria-label="Start date"
                value={filters.startDate}
                onChange={(e) => updateFilter({ startDate: e.target.value })}
                className={SELECT_CLS}
              />
              <span className="text-[11px] text-[#94A3B8]">to</span>
              <input
                type="date"
                aria-label="End date"
                value={filters.endDate}
                onChange={(e) => updateFilter({ endDate: e.target.value })}
                className={SELECT_CLS}
              />
            </div>
          )}

          {moreOpen && (
            <>
              <select
                aria-label="Filter by department"
                value={filters.department}
                onChange={(e) => updateFilter({ department: e.target.value, categoryId: '' })}
                className={SELECT_CLS}
              >
                <option value="">All Collections</option>
                <option value="women">Women&apos;s Collection</option>
                <option value="men">Men&apos;s Collection</option>
              </select>

              {scopedCategories.length > 0 && (
                <select
                  aria-label="Filter by category"
                  value={filters.categoryId}
                  onChange={(e) => updateFilter({ categoryId: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="">All Categories</option>
                  {scopedCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              {catalog.dressTypes?.length > 0 && (
                <select
                  aria-label="Filter by garment type"
                  value={filters.dressType}
                  onChange={(e) => updateFilter({ dressType: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="">All Garment Types</option>
                  {catalog.dressTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}

              {catalog.dressSizes?.length > 0 && (
                <select
                  aria-label="Filter by size"
                  value={filters.dressSize}
                  onChange={(e) => updateFilter({ dressSize: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="">All Sizes</option>
                  {catalog.dressSizes.map((sz) => (
                    <option key={sz} value={sz}>
                      Size {sz}
                    </option>
                  ))}
                </select>
              )}

              {catalog.dressColors?.length > 0 && (
                <select
                  aria-label="Filter by colour"
                  value={filters.dressColor}
                  onChange={(e) => updateFilter({ dressColor: e.target.value })}
                  className={SELECT_CLS}
                >
                  <option value="">All Colours</option>
                  {catalog.dressColors.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function StoreDetailDrawer({ store, onClose, data }) {
  const [tab, setTab] = useState('summary');

  useEffect(() => {
    setTab('summary');
  }, [store?.id]);

  const storeZones = useMemo(
    () => (data?.zones || []).filter((z) => String(z.store_id) === String(store?.id)),
    [data?.zones, store?.id]
  );

  const storeReaders = useMemo(() => {
    if (!store) return [];
    return (data?.storeReaders || []).filter((r) => {
      const ids = String(r.assigned_store_ids || '').split(',').filter(Boolean);
      return ids.includes(String(store.id));
    });
  }, [data?.storeReaders, store]);

  const storeTransitions = useMemo(
    () => (data?.transitions || []).filter((t) => String(t.store_id) === String(store?.id)),
    [data?.transitions, store?.id]
  );

  const storeTrends = useMemo(
    () => (data?.storeDailyTrends || []).filter((t) => String(t.store_id) === String(store?.id)),
    [data?.storeDailyTrends, store?.id]
  );

  const storeEvents = useMemo(
    () => (data?.recentActivity || []).filter((e) => String(e.store_id) === String(store?.id)),
    [data?.recentActivity, store?.id]
  );

  const tabs = [
    { id: 'summary', label: 'Summary' },
    { id: 'zones', label: `Zones (${storeZones.length})` },
    { id: 'readers', label: `Readers (${storeReaders.length})` },
    { id: 'movement', label: `Movement (${storeTransitions.length})` },
    { id: 'activity', label: 'Trends & RFID Activity' },
  ];

  return (
    <Drawer
      open={Boolean(store)}
      onClose={onClose}
      width="max-w-3xl"
      title={store ? store.name : ''}
      subtitle={store ? `${store.code} · ${store.city}, ${store.country} · ${store.timezone}` : ''}
    >
      {store && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F1F5F9]">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Store detail sections">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                    tab === t.id
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
                      : 'text-[#64748B] hover:text-[#172033] hover:bg-[#F8FAFC] border border-transparent'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <StatusBadge status={store.activity_status} label={store.activity_status === 'active' ? 'Active' : store.activity_status} />
          </div>

          {tab === 'summary' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Logical Zones</span>
                  <span className="text-[20px] font-bold text-[#172033] tabular-nums">{store.zone_count}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Assigned Readers</span>
                  <span className="text-[20px] font-bold text-[#2563EB] tabular-nums">{store.reader_count}</span>
                  <span className="text-[11px] text-[#64748B] ml-1">({store.active_reader_count} active)</span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Tagged Garments</span>
                  <span className="text-[20px] font-bold text-[#172033] tabular-nums">{store.tagged_products}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Qualified Interactions</span>
                  <span className="text-[20px] font-bold text-[#2563EB] tabular-nums">{Number(store.sessions || 0).toLocaleString()}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Avg Engagement</span>
                  <span className="text-[20px] font-bold text-[#172033] tabular-nums">{store.avg_duration_sec}s</span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">Inferred Movements</span>
                  <span className="text-[20px] font-bold text-[#172033] tabular-nums">{Number(store.movement_events || 0).toLocaleString()}</span>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#E2E8F0] bg-white space-y-2 text-[12px]">
                <h4 className="font-semibold text-[#172033]">Store Configuration</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#64748B]">
                  <div>Store Code: <strong className="text-[#172033] font-mono">{store.code}</strong></div>
                  <div>Location: <strong className="text-[#172033]">{store.city}, {store.country}</strong></div>
                  <div>Timezone: <strong className="text-[#172033]">{store.timezone}</strong></div>
                  <div>Floor Area: <strong className="text-[#172033]">{store.floor_area_sqm ? `${store.floor_area_sqm} sqm` : 'N/A'}</strong></div>
                </div>
              </div>
            </div>
          )}

          {tab === 'zones' && (
            <div className="space-y-4">
              {storeZones.filter((z) => z.sessions > 0).length > 0 && (
                <div className="p-4 rounded-xl border border-[#E2E8F0] bg-white">
                  <h4 className="text-[13px] font-semibold text-[#172033] mb-3">Zone Engagement Ranking</h4>
                  <HorizontalBarChart
                    labels={storeZones.filter((z) => z.sessions > 0).slice(0, 8).map((z) => `${z.code} · ${z.name}`)}
                    values={storeZones.filter((z) => z.sessions > 0).slice(0, 8).map((z) => z.sessions)}
                    label="Qualified Sessions"
                    multiColor
                    colors={getZoneBarColors(storeZones.filter((z) => z.sessions > 0).slice(0, 8).map((z) => z.name))}
                    height={Math.max(180, Math.min(8, storeZones.filter((z) => z.sessions > 0).length) * 32)}
                  />
                </div>
              )}
              <DataTable
                rows={storeZones}
                enableColumnToggle={false}
                emptyTitle="No logical zones for this store"
                columns={[
                  { key: 'code', label: 'Zone ID', render: (z) => <span className="font-mono text-[12px]">{z.code}</span> },
                  { key: 'name', label: 'Zone', sortable: true, render: (z) => <span className="font-medium">{z.name}</span> },
                  { key: 'reader_count', label: 'Readers', align: 'right', sortable: true },
                  { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (z) => <span className="font-semibold text-[#2563EB]">{z.sessions}</span> },
                  { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (z) => `${z.avg_duration_sec}s` },
                  { key: 'engagementSharePct', label: 'Share', align: 'right', sortable: true, render: (z) => `${z.engagementSharePct}%` },
                ]}
              />
            </div>
          )}

          {tab === 'readers' && (
            <DataTable
              rows={storeReaders}
              enableColumnToggle={false}
              emptyTitle="No RFID readers assigned to this store"
              emptyDescription="Assign virtual or physical readers to this store's zones in RFID Monitoring."
              columns={[
                { key: 'reader_code', label: 'Reader', sortable: true, render: (r) => <span className="font-mono font-semibold text-[#172033]">{r.reader_code}</span> },
                { key: 'name', label: 'Name', sortable: true },
                {
                  key: 'pipeline',
                  label: 'Source',
                  render: (r) => (
                    <StatusBadge
                      status={r.pipeline === 'physical' ? 'online' : 'simulated'}
                      label={r.pipeline === 'physical' ? 'Physical' : 'Simulated'}
                    />
                  ),
                },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                {
                  key: 'assigned_zones',
                  label: 'Assigned Zones',
                  render: (r) => <span className="text-[12px] text-[#64748B]">{r.assigned_zones || 'Unassigned'}</span>,
                },
              ]}
            />
          )}

          {tab === 'movement' && (
            <div className="space-y-3">
              <p className="text-[12px] text-[#64748B] flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                Transitions are inferred from sequential RFID observations of garment EPCs and do not represent shopper tracking.
              </p>
              <DataTable
                rows={storeTransitions}
                enableColumnToggle={false}
                emptyTitle="No zone movement recorded for this store"
                columns={[
                  { key: 'from_zone', label: 'Origin Zone', sortable: true, render: (t) => <span className="font-medium">{t.from_zone}</span> },
                  { key: 'to_zone', label: 'Destination Zone', sortable: true, render: (t) => <span className="font-semibold text-[#172033]">{t.to_zone}</span> },
                  { key: 'direction', label: 'Direction', render: (t) => <span className="px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] text-[#475569]">{t.direction}</span> },
                  { key: 'transition_count', label: 'Count', align: 'right', sortable: true, render: (t) => <span className="font-semibold text-[#2563EB]">{t.transition_count}</span> },
                ]}
              />
            </div>
          )}

          {tab === 'activity' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-[#E2E8F0] bg-white">
                <h4 className="text-[13px] font-semibold text-[#172033] mb-3">Daily Engagement & Movement Trend</h4>
                <TrendLineChart
                  labels={storeTrends.map((t) => t.date)}
                  yLabel="Sessions / Transfers"
                  height={210}
                  datasets={[
                    { label: 'Qualified Sessions', data: storeTrends.map((t) => t.sessions), color: ANALYTICS_COLORS.primary, fill: true },
                    { label: 'Cross-Zone Movements', data: storeTrends.map((t) => t.transitions), color: ANALYTICS_COLORS.secondary },
                  ]}
                />
              </div>

              <div>
                <h4 className="text-[13px] font-semibold text-[#172033] mb-2">Recent RFID Activity</h4>
                <DataTable
                  rows={storeEvents.slice(0, 15)}
                  enableColumnToggle={false}
                  emptyTitle="No recent RFID detections"
                  emptyDescription="Processed RFID detections in this store appear here."
                  columns={[
                    {
                      key: 'event_timestamp',
                      label: 'Timestamp',
                      render: (e) => <span className="text-[12px] text-[#64748B] whitespace-nowrap">{String(e.event_timestamp || '').replace('T', ' ').slice(0, 19)}</span>,
                    },
                    {
                      key: 'product_name',
                      label: 'Garment',
                      render: (e) => (
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[#172033] truncate max-w-[180px]">{e.product_name || 'Unmapped Tag'}</div>
                          <div className="text-[11px] font-mono text-[#64748B]">{e.sku || e.tag_epc}</div>
                        </div>
                      ),
                    },
                    { key: 'zone_name', label: 'Zone', render: (e) => <span className="text-[12px]">{e.zone_code ? `${e.zone_code} · ${e.zone_name}` : (e.zone_name || '-')}</span> },
                    { key: 'reader_code', label: 'Reader', render: (e) => <span className="font-mono text-[12px]">{e.reader_code || '-'}</span> },
                    {
                      key: 'pipeline',
                      label: 'Source',
                      render: (e) => (
                        <StatusBadge
                          status={e.is_simulated ? 'simulated' : 'online'}
                          label={e.is_simulated ? 'Simulated' : 'Physical'}
                        />
                      ),
                    },
                  ]}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

export default function StoreIntelligencePage({ mode = 'overview' }) {
  const { filters, updateFilter, resetFilters, catalog } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Zone overview states
  const [selectedZone, setSelectedZone] = useState(null);
  const [heatmapView, setHeatmapView] = useState('floorplan');
  const [zoneView, setZoneView] = useState('chart');
  const [showAllZonesInChart, setShowAllZonesInChart] = useState(false);
  const [showZeroZones, setShowZeroZones] = useState(false);
  const [zonePage, setZonePage] = useState(1);

  // Movement table states
  const [movementSearch, setMovementSearch] = useState('');
  const [movementDirection, setMovementDirection] = useState('');
  const [movementPage, setMovementPage] = useState(1);

  // Contextual Store Detail Drawer
  const [detailStore, setDetailStore] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const zoneRes = await apiRequest(`/api/analytics/zones${buildQuery(filters)}`);
      setData(zoneRes);
      if (zoneRes.zones?.length) {
        setSelectedZone((prev) => zoneRes.zones.find((z) => z.id === prev?.id) || zoneRes.zones[0]);
      } else {
        setSelectedZone(null);
      }
      setDetailStore((prev) => {
        if (!prev) return null;
        return (zoneRes.stores || []).find((s) => s.id === prev.id) || null;
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setZonePage(1);
    setMovementPage(1);
  }, [filters, movementSearch, movementDirection, showZeroZones]);

  function heatColor(ratio) {
    if (ratio >= 0.75) return 'bg-[#1E40AF] text-white border-[#1E40AF]';
    if (ratio >= 0.45) return 'bg-[#2563EB] text-white border-[#2563EB]';
    if (ratio >= 0.2) return 'bg-[#60A5FA] text-white border-[#60A5FA]';
    return 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]';
  }

  const allStores = data?.stores || [];
  const allZones = data?.zones || [];

  const visibleZones = useMemo(() => {
    if (showZeroZones || allZones.every((z) => z.sessions === 0)) return allZones;
    const active = allZones.filter((z) => z.sessions > 0);
    return active.length > 0 ? active : allZones;
  }, [allZones, showZeroZones]);

  const chartZones = useMemo(() => {
    if (showAllZonesInChart || visibleZones.length <= 8) return visibleZones;
    return visibleZones.slice(0, 8);
  }, [visibleZones, showAllZonesInChart]);

  const { slice: pagedZones, pagination: zonePagination } = useMemo(
    () => paginateRows(visibleZones, zonePage, 8),
    [visibleZones, zonePage]
  );

  const filteredTransitions = useMemo(() => {
    const q = movementSearch.trim().toLowerCase();
    return (data?.transitions || []).filter((t) => {
      if (movementDirection && t.direction !== movementDirection) return false;
      if (!q) return true;
      return `${t.from_zone} ${t.from_code} ${t.to_zone} ${t.to_code} ${t.store_name} ${t.direction}`
        .toLowerCase()
        .includes(q);
    });
  }, [data?.transitions, movementSearch, movementDirection]);

  const { slice: pagedTransitions, pagination: movementPagination } = useMemo(
    () => paginateRows(filteredTransitions, movementPage, 8),
    [filteredTransitions, movementPage]
  );

  const titles = {
    overview: {
      title: 'Store Overview',
      subtitle: 'Monitor store performance, zone activity and product movement.',
    },
    zones: { title: 'Store Zones', subtitle: 'Compare product interaction volume across store sections.' },
    'zone-performance': { title: 'Store Zone Performance', subtitle: 'Product sessions, engagement duration, and peak hours per section.' },
    heatmap: { title: 'Store Zone Heatmap', subtitle: 'Visual engagement intensity across logical floor zones.' },
    movement: { title: 'Product Movement Patterns', subtitle: 'Inferred zone-to-zone garment transitions between displays and fitting suites.' },
    layout: { title: 'Store Layout Analytics', subtitle: "Evaluate merchandising layout effectiveness across Men's & Women's displays." },
  }[mode] || { title: 'Store Analytics', subtitle: '' };

  if (mode === 'overview') {
    const summary = data?.summary || {
      totalStores: allStores.length,
      taggedGarments: 0,
      qualifiedInteractions: data?.totalSessions || 0,
      avgDurationSec: 0,
      activeReaders: 0,
      totalReaders: 0,
      movementEvents: 0,
    };

    const zeroZoneCount = allZones.filter((z) => z.sessions === 0).length;
    const primaryStore = allStores[0] || null;

    return (
      <div className="space-y-5">
        <SectionTabs section="store_analytics" />

        {/* A. Compact Page Header with primary Date & Store controls on the right */}
        <PageHeader
          title={titles.title}
          subtitle={titles.subtitle}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                <select
                  aria-label="Date range"
                  value={filters.datePreset}
                  onChange={(e) => updateFilter({ datePreset: e.target.value })}
                  className={SELECT_CLS}
                >
                  {Object.entries(DATE_PRESET_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              {primaryStore && (
                <Button variant="secondary" size="sm" onClick={() => setDetailStore(primaryStore)}>
                  {primaryStore.name}
                </Button>
              )}
            </div>
          }
        />

        {/* B. Single Compact Filter Toolbar */}
        <StoreOverviewToolbar
          filters={filters}
          updateFilter={updateFilter}
          resetFilters={resetFilters}
          catalog={catalog}
          zonesCount={allZones.length}
          readersCount={summary.totalReaders}
        />

        {loading && <LoadingState message="Loading store overview analytics..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && data && (
          <div className="space-y-5">
            {/* C. Executive KPI Row (6 concise, non-duplicated cards) */}
            <section aria-label="Store overview key metrics" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
              <OverviewKpiTile
                title="Store Zones"
                value={allZones.length}
                icon={Building2}
                context={primaryStore?.name || 'StyleHub Fashion Store'}
              />
              <OverviewKpiTile
                title="Tagged Garments"
                value={summary.taggedGarments}
                icon={Tag}
                context="EPC-mapped fashion SKUs"
              />
              <OverviewKpiTile
                title="Qualified Interactions"
                value={summary.qualifiedInteractions}
                icon={Activity}
                context={DATE_PRESET_LABELS[filters.datePreset] || 'Selected window'}
              />
              <OverviewKpiTile
                title="Avg Duration"
                value={summary.avgDurationSec}
                unit="sec"
                icon={Clock}
                context="Mean garment dwell"
              />
              <OverviewKpiTile
                title="Active Readers"
                value={summary.activeReaders}
                icon={Radio}
                context={`of ${summary.totalReaders} configured`}
              />
              <OverviewKpiTile
                title="Movement Events"
                value={summary.movementEvents}
                icon={Navigation}
                context="Inferred zone shifts"
              />
            </section>

            {/* D. Store Performance Comparison Table */}
            <Card
              title="Store Performance"
              subtitle="Click any store row to open zone performance, reader assignments, movement and RFID activity"
            >
              <DataTable
                rows={allStores}
                enableColumnToggle={false}
                onRowClick={(store) => setDetailStore(store)}
              emptyTitle="No store data matches active filters"
                emptyDescription="Adjust your zone or collection filters to inspect StyleHub Fashion Store performance."
                columns={[
                  {
                    key: 'name',
                    label: 'Store Name',
                    sortable: true,
                    render: (s) => (
                      <div className="min-w-0" data-testid="store-comparison-row">
                        <div className="font-semibold text-[#172033] flex items-center gap-2">
                          <span>{s.name}</span>
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">{s.code}</div>
                      </div>
                    ),
                  },
                  {
                    key: 'city',
                    label: 'Location',
                    sortable: true,
                    render: (s) => (
                      <span className="text-[#475569] whitespace-nowrap">
                        {s.city}, {s.country}
                      </span>
                    ),
                  },
                  { key: 'zone_count', label: 'Zones', align: 'right', sortable: true },
                  {
                    key: 'reader_count',
                    label: 'Readers',
                    align: 'right',
                    sortable: true,
                    render: (s) => (
                      <span className="tabular-nums">
                        <strong className="text-[#172033]">{s.reader_count}</strong>
                        <span className="text-[11px] text-[#64748B] ml-1">({s.active_reader_count} active)</span>
                      </span>
                    ),
                  },
                  { key: 'tagged_products', label: 'Tagged Products', align: 'right', sortable: true },
                  {
                    key: 'sessions',
                    label: 'Qualified Interactions',
                    align: 'right',
                    sortable: true,
                    render: (s) => <span className="font-semibold text-[#2563EB]">{Number(s.sessions || 0).toLocaleString()}</span>,
                  },
                  {
                    key: 'avg_duration_sec',
                    label: 'Avg Duration',
                    align: 'right',
                    sortable: true,
                    render: (s) => `${s.avg_duration_sec}s`,
                  },
                  {
                    key: 'activity_status',
                    label: 'Status',
                    render: (s) => (
                      <StatusBadge
                        status={s.activity_status}
                        label={s.activity_status === 'active' ? 'Active' : s.activity_status === 'idle' ? 'Idle' : 'Inactive'}
                      />
                    ),
                  },
                  {
                    key: 'action',
                    label: '',
                    align: 'right',
                    render: (s) => (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetailStore(s);
                        }}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap cursor-pointer"
                      >
                        <span>Details</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    ),
                  },
                ]}
              />
            </Card>

            {/* E. Zone Engagement (Chart | Table switcher) */}
            <Card
              title="Zone Engagement"
              subtitle={
                selectedZone
                  ? `Focused: ${selectedZone.code} · ${selectedZone.name} (${selectedZone.store_name}) — ${selectedZone.sessions} sessions, ${selectedZone.avg_duration_sec}s avg`
                  : 'Compare qualified garment interaction sessions and average dwell time across logical zones'
              }
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {zeroZoneCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowZeroZones((v) => !v)}
                      className={`h-8 px-2.5 rounded-lg text-[11.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        showZeroZones
                          ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B] hover:text-[#172033]'
                      }`}
                    >
                      {showZeroZones ? `Showing all ${allZones.length}` : `Active only (${visibleZones.length})`}
                    </button>
                  )}

                  <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]" role="group" aria-label="Zone view switcher">
                    <button
                      type="button"
                      onClick={() => setZoneView('chart')}
                      aria-pressed={zoneView === 'chart'}
                      className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        zoneView === 'chart'
                          ? 'bg-white text-[#2563EB] shadow-xs font-semibold'
                          : 'text-[#64748B] hover:text-[#172033]'
                      }`}
                    >
                      <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Chart</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoneView('table')}
                      aria-pressed={zoneView === 'table'}
                      className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        zoneView === 'table'
                          ? 'bg-white text-[#2563EB] shadow-xs font-semibold'
                          : 'text-[#64748B] hover:text-[#172033]'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Table</span>
                    </button>
                  </div>
                </div>
              }
            >
              {visibleZones.length === 0 ? (
                <EmptyState
                  icon={Layers}
                  title="No zone activity in this filter scope"
                  description="Clear active filters or select a wider date range to inspect zone engagement."
                />
              ) : zoneView === 'chart' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                    <div className="xl:col-span-7 min-w-0">
                      <HorizontalBarChart
                        labels={chartZones.map((z) =>
                          isMultiStore ? `${z.code} · ${z.name} (${z.store_code})` : `${z.code} · ${z.name}`
                        )}
                        values={chartZones.map((z) => z.sessions)}
                        label="Qualified Sessions"
                        multiColor
                        colors={getZoneBarColors(chartZones.map((z) => z.name))}
                        height={Math.max(220, chartZones.length * 32)}
                        onBarClick={(idx) => {
                          if (chartZones[idx]) setSelectedZone(chartZones[idx]);
                        }}
                      />
                    </div>

                    <div className="xl:col-span-5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3.5 space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E2E8F0]">
                        <span className="text-[12px] font-semibold text-[#172033]">
                          Zone Comparison ({chartZones.length})
                        </span>
                        <span className="text-[11px] text-[#64748B]">Sessions · Avg Dwell · Share</span>
                      </div>

                      <div className={`divide-y divide-[#E2E8F0]/70 ${showAllZonesInChart ? 'max-h-[380px] overflow-y-auto pr-0.5' : ''}`}>
                        {chartZones.map((z) => {
                          const isSelected = selectedZone?.id === z.id;
                          return (
                            <button
                              key={z.id}
                              type="button"
                              onClick={() => setSelectedZone(z)}
                              className={`w-full py-2 px-2.5 text-left rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                isSelected ? 'bg-[#EFF6FF] border border-[#BFDBFE]' : 'hover:bg-white'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[12.5px] font-medium text-[#172033] truncate">
                                  <span className="font-mono text-[11px] text-[#64748B] mr-1.5">{z.code}</span>
                                  {z.name}
                                </div>
                                <div className="text-[11px] text-[#64748B] truncate">
                                  {z.store_name} · {z.reader_count} {z.reader_count === 1 ? 'reader' : 'readers'}
                                </div>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                <div className="text-[12.5px] font-semibold text-[#2563EB]">{z.sessions}</div>
                                <div className="text-[11px] text-[#64748B]">
                                  {z.avg_duration_sec}s · {z.engagementSharePct}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {visibleZones.length > 8 && (
                    <div className="flex justify-end">
                      <Button
                        variant="tertiary"
                        size="sm"
                        onClick={() => setShowAllZonesInChart((v) => !v)}
                      >
                        {showAllZonesInChart
                          ? 'Show top 8 zones'
                          : `Show all ${visibleZones.length} zones`}
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <DataTable
                  rows={pagedZones}
                  pagination={zonePagination}
                  onPageChange={setZonePage}
                  enableColumnToggle={false}
                  onRowClick={(z) => setSelectedZone(z)}
                  columns={[
                    { key: 'code', label: 'Zone ID', sortable: true, render: (z) => <span className="font-mono text-[12px] text-[#475569]">{z.code}</span> },
                    {
                      key: 'name',
                      label: 'Zone Name',
                      sortable: true,
                      render: (z) => <span className="font-medium text-[#172033]">{z.name}</span>,
                    },
                    { key: 'store_name', label: 'Store', sortable: true },
                    {
                      key: 'reader_count',
                      label: 'Associated Readers',
                      render: (z) =>
                        z.readers?.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {z.readers.map((r) => (
                              <span
                                key={r.id}
                                className="px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#334155]"
                              >
                                {r.reader_code}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#94A3B8]">None</span>
                        ),
                    },
                    {
                      key: 'sessions',
                      label: 'Qualified Sessions',
                      align: 'right',
                      sortable: true,
                      render: (z) => <span className="font-semibold text-[#2563EB]">{z.sessions.toLocaleString()}</span>,
                    },
                    {
                      key: 'avg_duration_sec',
                      label: 'Avg Duration',
                      align: 'right',
                      sortable: true,
                      render: (z) => `${z.avg_duration_sec}s`,
                    },
                    {
                      key: 'engagementSharePct',
                      label: 'Engagement Share',
                      align: 'right',
                      sortable: true,
                      render: (z) => `${z.engagementSharePct}%`,
                    },
                  ]}
                />
              )}
            </Card>

            {/* F. Inferred Product Movement Table */}
            <Card
              title="Product Movement (Inferred RFID Transitions)"
              subtitle="Inferred from sequential RFID detections of the same garment EPC across logical zones — not individual shopper journeys"
              action={
                <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <Info className="w-3 h-3 text-[#2563EB]" aria-hidden="true" />
                  <span>RFID-Inferred Only</span>
                </span>
              }
            >
              <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={movementSearch}
                    onChange={(e) => setMovementSearch(e.target.value)}
                    placeholder="Search origin, destination, store..."
                    aria-label="Search product movement transitions"
                    className="w-full h-8 pl-8 pr-7 text-[12px] bg-white border border-[#E2E8F0] rounded-lg text-[#172033] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
                  />
                  {movementSearch && (
                    <button
                      type="button"
                      onClick={() => setMovementSearch('')}
                      aria-label="Clear movement search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#2563EB] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter movement direction"
                    value={movementDirection}
                    onChange={(e) => setMovementDirection(e.target.value)}
                    className={SELECT_CLS}
                  >
                    <option value="">All Directions</option>
                    <option value="Display -> Fitting">Display -&gt; Fitting</option>
                    <option value="Fitting -> Display">Fitting -&gt; Display</option>
                    <option value="To Billing">To Billing</option>
                    <option value="Cross-Zone">Cross-Zone</option>
                  </select>
                </div>
              </div>

              <DataTable
                rows={pagedTransitions}
                pagination={movementPagination}
                onPageChange={setMovementPage}
                enableColumnToggle={false}
                emptyTitle="No inferred zone transitions found"
                emptyDescription="Adjust filters or search text to view cross-zone garment transfers."
                columns={[
                  {
                    key: 'from_zone',
                    label: 'Origin Zone',
                    sortable: true,
                    render: (t) => (
                      <span className="font-medium text-[#172033]">
                        <span className="font-mono text-[11px] text-[#64748B] mr-1.5">{t.from_code}</span>
                        {t.from_zone}
                      </span>
                    ),
                  },
                  {
                    key: 'to_zone',
                    label: 'Destination Zone',
                    sortable: true,
                    render: (t) => (
                      <span className="font-semibold text-[#172033]">
                        <span className="font-mono text-[11px] text-[#64748B] mr-1.5">{t.to_code}</span>
                        {t.to_zone}
                      </span>
                    ),
                  },
                  {
                    key: 'transition_count',
                    label: 'Transitions',
                    align: 'right',
                    sortable: true,
                    render: (t) => <span className="font-semibold text-[#2563EB]">{Number(t.transition_count || 0).toLocaleString()}</span>,
                  },
                  { key: 'store_name', label: 'Store', sortable: true },
                  {
                    key: 'direction',
                    label: 'Movement Direction',
                    sortable: true,
                    render: (t) => (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px] font-medium text-[#334155] whitespace-nowrap">
                        {t.direction}
                      </span>
                    ),
                  },
                ]}
              />
            </Card>
          </div>
        )}

        {/* G. Contextual Store Detail Slide-Over Drawer */}
        <StoreDetailDrawer store={detailStore} onClose={() => setDetailStore(null)} data={data} />
      </div>
    );
  }

  // Preserved sub-modes: zones, zone-performance, heatmap, movement, layout
  return (
    <div className="space-y-6">
      <SectionTabs section="store_analytics" />
      <PageHeader title={titles.title} subtitle={titles.subtitle} />
      <FilterBar collapsibleAdvanced compact />

      {loading && <LoadingState message="Loading store zone analytics..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {['heatmap', 'layout'].includes(mode) && (
            <Card
              title="Store Engagement Heatmap"
              subtitle={data.layoutNote}
              action={
                <div className="flex items-center gap-3">
                  <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <span>Low</span>
                    <span className="w-3 h-3 rounded bg-[#EFF6FF] border border-[#BFDBFE]" />
                    <span className="w-3 h-3 rounded bg-[#60A5FA]" />
                    <span className="w-3 h-3 rounded bg-[#2563EB]" />
                    <span className="w-3 h-3 rounded bg-[#1E40AF]" />
                    <span>High</span>
                  </div>
                  <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setHeatmapView('floorplan')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        heatmapView === 'floorplan' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                      }`}
                    >
                      Floorplan
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeatmapView('grid')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        heatmapView === 'grid' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                      }`}
                    >
                      Zone Grid
                    </button>
                  </div>
                </div>
              }
            >
              <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-2.5 mb-5 flex items-center gap-2.5 text-[12px] text-[#172033]">
                <Info className="w-4 h-4 text-[#D97706] shrink-0" />
                <span>
                  Illustrative logical floorplan scaled by fashion product interaction sessions. Click any zone to inspect readers and metrics.
                </span>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8">
                  {heatmapView === 'floorplan' ? (
                    <div className="space-y-5">
                      {Array.from(new Set(visibleZones.map((z) => z.store_name))).map((storeName) => {
                        const storeZones = visibleZones.filter((z) => z.store_name === storeName);
                        return (
                          <div key={storeName} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-[12px] font-semibold text-[#172033]">{storeName} — Logical Zone View</span>
                              <span className="text-[11px] text-[#64748B]">{storeZones.length} zones</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 auto-rows-[minmax(104px,auto)]">
                              {storeZones.map((z) => (
                                <button
                                  key={z.id}
                                  type="button"
                                  onClick={() => setSelectedZone(z)}
                                  style={{
                                    gridColumn: z.layout_w ? `span ${Math.min(6, Math.max(2, z.layout_w))}` : 'span 2',
                                  }}
                                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${heatColor(z.intensityRatio)} ${
                                    selectedZone?.id === z.id ? 'ring-2 ring-offset-2 ring-[#2563EB] shadow-md' : 'hover:opacity-95'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-mono uppercase opacity-80">{z.code}</span>
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/10">
                                      {z.engagementSharePct}%
                                    </span>
                                  </div>
                                  <div className="my-1">
                                    <div className="text-[13px] font-semibold leading-snug">{z.name}</div>
                                    <div className="text-[10px] opacity-80 capitalize">{z.zone_type?.replace('_', ' ')}</div>
                                  </div>
                                  <div className="pt-2 border-t border-current/15 flex items-center justify-between text-[11px]">
                                    <span>{z.sessions} sessions</span>
                                    <span>{z.avg_duration_sec}s avg</span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {visibleZones.map((z) => (
                        <button
                          key={z.id}
                          type="button"
                          onClick={() => setSelectedZone(z)}
                          className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${heatColor(z.intensityRatio)} ${
                            selectedZone?.id === z.id ? 'ring-2 ring-offset-2 ring-[#2563EB] shadow-md' : 'hover:opacity-95'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono uppercase opacity-80">{z.code}</span>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-black/10">
                              {z.engagementSharePct}% share
                            </span>
                          </div>
                          <div className="text-[14px] font-semibold mt-2 leading-snug">{z.name}</div>
                          <div className="text-[11px] opacity-80 mt-0.5">{z.store_name}</div>
                          <div className="mt-4 pt-2.5 border-t border-current/15 flex items-center justify-between text-[12px]">
                            <span>{z.sessions} sessions</span>
                            <span>{z.avg_duration_sec}s avg</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="xl:col-span-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-5">
                  {selectedZone ? (
                    <div className="space-y-4">
                      <div className="flex items-center gap-2 text-[#172033]">
                        <MapPin className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <h4 className="text-[15px] font-semibold">{selectedZone.name}</h4>
                      </div>
                      <p className="text-[12px] text-[#64748B]">{selectedZone.description || 'Store zone analytics summary'}</p>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Sessions</span>
                          <span className="text-[18px] font-semibold text-[#172033]">{selectedZone.sessions}</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Per Active Hr</span>
                          <span className="text-[18px] font-semibold text-[#16A34A]">{selectedZone.sessionsPerActiveHour}</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Avg Duration</span>
                          <span className="text-[18px] font-semibold text-[#172033]">{selectedZone.avg_duration_sec}s</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Peak Hour</span>
                          <span className="text-[13px] font-semibold text-[#2563EB] mt-1 block">{selectedZone.peakHour}</span>
                        </div>
                      </div>
                      <div>
                        <h5 className="text-[12px] font-semibold text-[#172033] mb-2">
                          Associated Readers ({selectedZone.readers?.length || 0})
                        </h5>
                        <div className="space-y-1.5">
                          {selectedZone.readers?.map((r) => (
                            <div key={r.id} className="bg-white px-3 py-2 rounded-lg border border-[#E2E8F0] flex items-center justify-between text-[12px]">
                              <span className="font-mono font-semibold text-[#172033]">{r.reader_code}</span>
                              <StatusBadge status={r.status} />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[13px] text-[#64748B]">Select any zone tile to inspect readers and metrics.</p>
                  )}
                </div>
              </div>
            </Card>
          )}

          {['zone-performance', 'zones', 'layout'].includes(mode) && (
            <div className="space-y-6">
              <ChartCard
                title="Engagement by Store Zone"
                subtitle="Qualified fashion sessions across active logical zones"
                exportLabels={chartZones.map((z) => `${z.code} · ${z.name} (${z.store_code})`)}
                exportDatasets={[
                  { label: 'Sessions', data: chartZones.map((z) => z.sessions) },
                  { label: 'Avg Duration (s)', data: chartZones.map((z) => z.avg_duration_sec) },
                ]}
              >
                {chartZones.length > 5 ? (
                  <HorizontalBarChart
                    labels={chartZones.map((z) => `${z.code} · ${z.name} (${z.store_code})`)}
                    values={chartZones.map((z) => z.sessions)}
                    label="Sessions"
                    multiColor
                    colors={getZoneBarColors(chartZones.map((z) => z.name))}
                    height={Math.max(240, chartZones.length * 32)}
                    onBarClick={(idx) => {
                      if (chartZones[idx]) setSelectedZone(chartZones[idx]);
                    }}
                  />
                ) : (
                  <VerticalBarChart
                    labels={chartZones.map((z) => `${z.code} · ${z.name}`)}
                    yLabel="Sessions / Seconds"
                    datasets={[
                      { label: 'Sessions', data: chartZones.map((z) => z.sessions), color: ANALYTICS_COLORS.primary },
                      { label: 'Avg Duration (s)', data: chartZones.map((z) => z.avg_duration_sec), color: ANALYTICS_COLORS.warning },
                    ]}
                  />
                )}
              </ChartCard>

              <Card title="Zone Metrics Table" subtitle="Engagement share and peak product interaction windows">
                <DataTable
                  rows={pagedZones}
                  pagination={zonePagination}
                  onPageChange={setZonePage}
                  columns={[
                    { key: 'code', label: 'Code', render: (z) => <span className="font-mono text-[12px]">{z.code}</span> },
                    { key: 'name', label: 'Zone Name', sortable: true, render: (z) => <span className="font-medium text-[#172033]">{z.name}</span> },
                    { key: 'store_name', label: 'Store', sortable: true },
                    { key: 'reader_count', label: 'Readers', align: 'right', sortable: true },
                    { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (z) => <span className="font-semibold text-[#2563EB]">{z.sessions}</span> },
                    { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (z) => `${z.avg_duration_sec}s` },
                    { key: 'engagementSharePct', label: 'Share', align: 'right', sortable: true, render: (z) => `${z.engagementSharePct}%` },
                    { key: 'peakHour', label: 'Peak Hour' },
                  ]}
                />
              </Card>
            </div>
          )}

          {mode === 'movement' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartCard
                  title="Top Zone-to-Zone Garment Flows"
                  subtitle="Most frequent inferred garment transitions between logical zones"
                  exportLabels={filteredTransitions.slice(0, 8).map((t) => `${t.from_zone} -> ${t.to_zone}`)}
                  exportDatasets={[{ label: 'Transitions', data: filteredTransitions.slice(0, 8).map((t) => t.transition_count) }]}
                >
                  <HorizontalBarChart
                    labels={filteredTransitions.slice(0, 8).map((t) => `${t.from_zone} -> ${t.to_zone}`)}
                    values={filteredTransitions.slice(0, 8).map((t) => t.transition_count)}
                    label="Transitions"
                    multiColor
                    colors={getDistinctSeriesColors(filteredTransitions.slice(0, 8).map((t) => `${t.from_zone} -> ${t.to_zone}`))}
                    height={250}
                  />
                </ChartCard>

                <ChartCard
                  title="Product Movement Trends"
                  subtitle="Daily cross-zone garment transfers over the active reporting window"
                  exportLabels={(data.movementTrend || []).map((m) => m.date)}
                  exportDatasets={[{ label: 'Cross-Zone Transfers', data: (data.movementTrend || []).map((m) => m.transitions) }]}
                >
                  <TrendLineChart
                    labels={(data.movementTrend || []).map((m) => m.date)}
                    yLabel="Transfers"
                    height={250}
                    datasets={[{ label: 'Cross-Zone Transfers', data: (data.movementTrend || []).map((m) => m.transitions), color: ANALYTICS_COLORS.secondary, fill: true }]}
                  />
                </ChartCard>
              </div>

              <Card
                title="Inferred Garment Zone Transitions"
                subtitle="Inferred when the same garment RFID tag moves between logical zones — does not represent shopper journeys"
              >
                <DataTable
                  rows={pagedTransitions}
                  pagination={movementPagination}
                  onPageChange={setMovementPage}
                  searchValue={movementSearch}
                  onSearchChange={setMovementSearch}
                  searchPlaceholder="Search origin, destination, store..."
                  emptyTitle="No zone transitions recorded"
                  emptyDescription="Cross-zone movement appears when tagged garments move between adjacent reader zones."
                  columns={[
                    { key: 'store_name', label: 'Store', sortable: true },
                    { key: 'from_zone', label: 'Origin Zone', sortable: true, render: (t) => <span className="font-medium">{t.from_zone}</span> },
                    { key: 'to_zone', label: 'Destination Zone', sortable: true, render: (t) => <span className="font-semibold text-[#172033]">{t.to_zone}</span> },
                    { key: 'direction', label: 'Direction', sortable: true },
                    { key: 'transition_count', label: 'Transitions', align: 'right', sortable: true, render: (t) => <span className="font-semibold text-[#2563EB]">{t.transition_count}</span> },
                  ]}
                />
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
