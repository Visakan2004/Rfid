import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Filter, Info, Layers, Navigation, Radio, Repeat, Shirt } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import {
  Card,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  FilterBar,
  KpiCard,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';
import {
  CHART_PALETTE,
  ChartCard,
  DonutChart,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

export default function InteractionAnalyticsPage({ mode = 'overview' }) {
  const { filters } = useFilters();
  const [data, setData] = useState(null);
  const [prefsData, setPrefsData] = useState(null);
  const [zonesData, setZonesData] = useState(null);
  const [biData, setBiData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [classification, setClassification] = useState('');
  const [sortBy, setSortBy] = useState('first_detected_at');
  const [sortDir, setSortDir] = useState('DESC');
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedProductId, setSelectedProductId] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery({
        ...filters,
        page,
        pageSize: 20,
        search,
        classification,
        sortBy,
        sortDir,
      });
      const baseQs = buildQuery(filters);
      const requests = [apiRequest(`/api/analytics/interactions${qs}`)];

      if (mode === 'preferences') {
        requests.push(apiRequest(`/api/analytics/products${baseQs}`));
      } else {
        requests.push(Promise.resolve(null));
      }

      if (mode === 'funnel' || mode === 'sessions') {
        requests.push(apiRequest(`/api/analytics/zones${baseQs}`));
      } else {
        requests.push(Promise.resolve(null));
      }

      if (mode === 'sessions') {
        requests.push(apiRequest(`/api/analytics/business-intelligence${baseQs}`));
      } else {
        requests.push(Promise.resolve(null));
      }

      const [interRes, prodRes, zoneRes, biRes] = await Promise.all(requests);
      setData(interRes);
      setPrefsData(prodRes);
      setZonesData(zoneRes);
      setBiData(biRes);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters, mode, page, search, classification, sortBy, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [filters, search, classification, mode]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const titles = {
    overview: {
      title: 'Customer Engagement',
      subtitle: 'Interaction frequency, daily session velocity, and qualified reads vs raw tag pings.',
    },
    preferences: {
      title: 'Dress & Product Preferences',
      subtitle: "Most interacted Men's & Women's products, colours, sizes, and garment styles.",
    },
    duration: {
      title: 'Interaction Duration',
      subtitle: 'Average, median, and sustained interaction duration distributions across products.',
    },
    sessions: {
      title: 'Shopping Behaviour',
      subtitle: 'Hourly browsing patterns, store zone activity, and individual interaction sessions.',
    },
    repeat: {
      title: 'Repeat Engagement',
      subtitle: 'Garments generating repeated qualified customer pickups within the measurement period.',
    },
    'product-engagement': {
      title: 'Engagement Segmentation',
      subtitle: 'Classify interaction sessions into Short, Medium, and Long engagement levels.',
    },
    funnel: {
      title: 'Customer Journey Analysis',
      subtitle: 'Aggregated garment movement across instrumented RFID zones and engagement stages.',
    },
    'visit-trends': {
      title: 'Customer Engagement Trends',
      subtitle: 'Daily qualified product sessions and distinct active tag clusters over time.',
    },
  }[mode] || { title: 'Customer Analysis', subtitle: '' };

  const sizes = prefsData?.breakdowns?.sizes || [];
  const rawColors = prefsData?.breakdowns?.colors || [];
  const topColors = rawColors.length > 6
    ? [
        ...rawColors.slice(0, 6),
        { label: 'Other', sessions: rawColors.slice(6).reduce((acc, c) => acc + c.sessions, 0) },
      ]
    : rawColors;
  const topCategories = (prefsData?.breakdowns?.categories?.length ? prefsData.breakdowns.categories : prefsData?.breakdowns?.types || []).slice(0, 10);
  const topPrefProducts = (prefsData?.products || []).slice(0, 8);

  return (
    <div className="space-y-6">
      <SectionTabs section="customer_analysis" />
      <PageHeader title={titles.title} subtitle={titles.subtitle} />
      <FilterBar />

      {loading && <LoadingState message="Analyzing customer interaction telemetry..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* 4 Essential Customer Analysis KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              title="Qualified Sessions"
              value={data.metrics.totalSessions}
              unit="sessions"
              subValue={`${data.metrics.totalDetections.toLocaleString()} raw RFID reads`}
              tooltip={`Grouped from ${data.metrics.totalDetections} valid RFID detections (${data.rules.inactivityTimeoutSec}s timeout).`}
              icon={Layers}
            />
            <KpiCard
              title="Avg / Median Duration"
              value={`${data.metrics.avgDurationSec}s / ${data.metrics.medianDurationSec}s`}
              subValue={`Max session: ${data.metrics.maxDurationSec}s`}
              tooltip="Mean and median elapsed seconds between first and last valid tag read in a session."
              icon={Clock}
            />
            <KpiCard
              title="Repeat Engagement Rate"
              value={data.metrics.repeatInteractionRate}
              unit="%"
              subValue={`${data.metrics.repeatNumerator} of ${data.metrics.repeatDenominator} active SKUs`}
              tooltip="Percentage of interacted products with >1 qualified session in period."
              icon={Repeat}
            />
            <KpiCard
              title="Interactions / Hour"
              value={data.metrics.interactionsPerHour}
              unit="sessions/hr"
              subValue={`${data.metrics.longCount} deep engagement (> ${data.rules.mediumMaxSec}s)`}
              tooltip="Qualified interaction sessions divided by total hours in the active date window."
              icon={Filter}
            />
          </div>

          {/* 1. Customer Engagement */}
          {(mode === 'overview' || mode === 'visit-trends') && (
            <div className="space-y-6">
              <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl px-4 py-3 flex items-start gap-2.5 text-[12px] text-[#172033]">
                <Info className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                <span>
                  <strong>Anonymous Garment Telemetry:</strong> RFID tag reads measure garment handling and tray/zone presence; they do not identify individual shoppers.
                </span>
              </div>
              <ChartCard
                title="Daily Qualified Sessions & Distinct Active Tags"
                subtitle="Compares total interaction sessions against unique garments picked up per day"
                exportLabels={data.dailyTrends.map((d) => d.date)}
                exportDatasets={[
                  { label: 'Sessions', data: data.dailyTrends.map((d) => d.sessions) },
                  { label: 'Distinct Active Tags', data: data.dailyTrends.map((d) => d.active_tags) },
                ]}
              >
                <TrendLineChart
                  labels={data.dailyTrends.map((d) => d.date)}
                  yLabel="Count"
                  height={290}
                  datasets={[
                    { label: 'Qualified Sessions', data: data.dailyTrends.map((d) => d.sessions), color: '#2563EB', fill: true },
                    { label: 'Distinct Active Tags', data: data.dailyTrends.map((d) => d.active_tags), color: '#0D9488' },
                  ]}
                />
              </ChartCard>
            </div>
          )}

          {/* 2. Dress & Product Preferences */}
          {mode === 'preferences' && prefsData && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartCard
                  title="Most Interacted Dresses & Garments"
                  subtitle="Click any bar to inspect SKU attributes and RFID zone breakdown"
                  exportLabels={topPrefProducts.map((p) => p.name)}
                  exportDatasets={[{ label: 'Sessions', data: topPrefProducts.map((p) => p.sessions) }]}
                >
                  <HorizontalBarChart
                    labels={topPrefProducts.map((p) => p.name)}
                    values={topPrefProducts.map((p) => p.sessions)}
                    label="Sessions"
                    color="#2563EB"
                    height={275}
                    onBarClick={(idx) => {
                      const p = topPrefProducts[idx];
                      if (p) setSelectedProductId(p.id);
                    }}
                  />
                </ChartCard>

                <ChartCard
                  title="Category & Style Preferences"
                  subtitle="Session distribution across active product categories"
                  exportLabels={topCategories.map((c) => c.label)}
                  exportDatasets={[{ label: 'Sessions', data: topCategories.map((c) => c.sessions) }]}
                >
                  <HorizontalBarChart
                    labels={topCategories.map((c) => c.department ? `${c.department === 'men' ? "Men's" : "Women's"} • ${c.label}` : c.label)}
                    values={topCategories.map((c) => c.sessions)}
                    label="Sessions"
                    color="#0D9488"
                    height={275}
                  />
                </ChartCard>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartCard
                  title="Size Engagement Breakdown"
                  subtitle="Sessions across stocked garment sizes"
                  exportLabels={sizes.map((s) => `Size ${s.label}`)}
                  exportDatasets={[{ label: 'Sessions', data: sizes.map((s) => s.sessions) }]}
                >
                  <VerticalBarChart
                    labels={sizes.map((s) => `Size ${s.label}`)}
                    yLabel="Sessions"
                    height={250}
                    datasets={[{ label: 'Sessions', data: sizes.map((s) => s.sessions), color: '#2563EB' }]}
                  />
                </ChartCard>

                <ChartCard
                  title="Colour Preferences"
                  subtitle="Share of customer interactions by garment colour"
                  exportLabels={topColors.map((c) => c.label)}
                  exportDatasets={[{ label: 'Sessions', data: topColors.map((c) => c.sessions) }]}
                >
                  <DonutChart
                    labels={topColors.map((c) => c.label)}
                    values={topColors.map((c) => c.sessions)}
                    colors={CHART_PALETTE}
                    height={250}
                  />
                </ChartCard>
              </div>
            </div>
          )}

          {/* 3 & 6. Duration / Engagement Segmentation Chart */}
          {(mode === 'duration' || mode === 'product-engagement') && (
            <ChartCard
              title="Engagement Level Distribution"
              subtitle={`Short (0–${data.rules.shortMaxSec}s), Medium (${data.rules.shortMaxSec + 1}–${data.rules.mediumMaxSec}s), Long (>${data.rules.mediumMaxSec}s)`}
              exportLabels={['Short Interaction', 'Medium Engagement', 'Long Deep Engagement']}
              exportDatasets={[{ label: 'Sessions', data: [data.metrics.shortCount, data.metrics.mediumCount, data.metrics.longCount] }]}
            >
              <VerticalBarChart
                labels={['Short Interaction', 'Medium Engagement', 'Long Deep Engagement']}
                yLabel="Qualified Sessions"
                height={265}
                datasets={[
                  {
                    label: 'Sessions',
                    data: [data.metrics.shortCount, data.metrics.mediumCount, data.metrics.longCount],
                    colors: ['#60A5FA', '#2563EB', '#1D4ED8'],
                  },
                ]}
              />
            </ChartCard>
          )}

          {/* 4. Shopping Behaviour Timing & Zone Pattern */}
          {mode === 'sessions' && (biData || zonesData) && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              {biData && (
                <ChartCard
                  title="Hourly Browsing Rhythm (UTC)"
                  subtitle="When customers interact with garments across the store day"
                  exportLabels={(biData.peakHours || []).map((h) => h.label)}
                  exportDatasets={[{ label: 'Sessions', data: (biData.peakHours || []).map((h) => h.sessions) }]}
                >
                  <VerticalBarChart
                    labels={(biData.peakHours || []).map((h) => h.label)}
                    yLabel="Sessions"
                    height={240}
                    datasets={[{ label: 'Hourly Sessions', data: (biData.peakHours || []).map((h) => h.sessions), color: '#2563EB' }]}
                  />
                </ChartCard>
              )}
              {zonesData && (
                <ChartCard
                  title="Zone Browsing Activity"
                  subtitle="Qualified garment handling across instrumented boutique sections"
                  exportLabels={(zonesData.zones || []).slice(0, 8).map((z) => z.name)}
                  exportDatasets={[{ label: 'Sessions', data: (zonesData.zones || []).slice(0, 8).map((z) => z.sessions) }]}
                >
                  <HorizontalBarChart
                    labels={(zonesData.zones || []).slice(0, 8).map((z) => z.name)}
                    values={(zonesData.zones || []).slice(0, 8).map((z) => z.sessions)}
                    label="Sessions"
                    color="#0D9488"
                    height={240}
                  />
                </ChartCard>
              )}
            </div>
          )}

          {/* 7. Customer Journey Analysis */}
          {mode === 'funnel' && (
            <div className="space-y-6">
              <Card
                title="Garment Engagement & Zone Journey Funnel"
                subtitle="Distinguishes observed RFID garment detections from unverified POS checkout stages"
              >
                <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl px-4 py-3 mb-4 flex items-start gap-2.5 text-[12px] text-[#172033]">
                  <Info className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                  <span>
                    RFID infrastructure measures aggregated garment handling and zone transitions across readers. It does not track individual customer identities, and POS conversion stays unmarked until POS checkout data is connected.
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {data.funnel.map((stage, idx) => (
                    <div key={idx} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                          Stage {idx + 1}
                        </span>
                        <StatusBadge
                          status={stage.basis === 'Observed' ? 'info' : stage.basis === 'Not Connected' ? 'warning' : 'success'}
                          label={stage.basis}
                        />
                      </div>
                      <div className="mt-3 text-[26px] font-semibold text-[#172033] tabular-nums">
                        {stage.count !== null ? stage.count.toLocaleString() : 'N/A'}
                      </div>
                      <div className="text-[13px] font-semibold text-[#172033] mt-1">{stage.stage}</div>
                      <p className="text-[12px] text-[#64748B] mt-1 leading-snug">{stage.description}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card
                title="Aggregated Garment Zone-to-Zone Transitions"
                subtitle="Captured only where consecutive tagged reads occur across distinct RFID reader zones"
              >
                <DataTable
                  rows={zonesData?.transitions || []}
                  emptyTitle="No zone transitions recorded"
                  emptyDescription="Cross-zone movement appears when tagged garments are carried between instrumented zones."
                  columns={[
                    { key: 'store_name', label: 'Boutique', sortable: true },
                    { key: 'from_zone', label: 'Origin Zone', render: (t) => <span className="font-medium text-[#172033]">{t.from_zone}</span> },
                    { key: 'arrow', label: '', render: () => <Navigation className="w-3.5 h-3.5 text-[#2563EB] rotate-90" /> },
                    { key: 'to_zone', label: 'Destination Zone', render: (t) => <span className="font-semibold text-[#172033]">{t.to_zone}</span> },
                    { key: 'transition_count', label: 'Transitions', align: 'right', sortable: true, render: (t) => <span className="font-semibold text-[#2563EB]">{t.transition_count}</span> },
                  ]}
                />
              </Card>
            </div>
          )}

          {/* 5. Repeat Engagement Table */}
          {mode === 'repeat' && (
            <Card title="Repeat Product Interactions" subtitle="SKUs with multiple qualified interaction sessions within the active window">
              <DataTable
                rows={data.repeatProducts}
                columns={[
                  { key: 'sku', label: 'SKU', render: (r) => <span className="font-mono text-[12px]">{r.sku}</span> },
                  {
                    key: 'name',
                    label: 'Product',
                    sortable: true,
                    render: (r) => (
                      <div className="flex items-center gap-2.5">
                        {r.image_url ? (
                          <img src={r.image_url} alt={r.name} className="w-9 h-9 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                            <Shirt className="w-4 h-4" />
                          </div>
                        )}
                        <span className="font-medium text-[#172033]">{r.name}</span>
                      </div>
                    ),
                  },
                  { key: 'department', label: 'Collection', render: (r) => <StatusBadge status={r.department === 'men' ? 'info' : 'success'} label={r.department === 'men' ? "Men's Wear" : "Women's Wear"} /> },
                  { key: 'category_name', label: 'Category', render: (r) => r.category_name || r.subcategory || '-' },
                  { key: 'size', label: 'Size', render: (r) => r.size || r.dress_size || '-' },
                  { key: 'color', label: 'Colour', render: (r) => r.color || r.dress_color || '-' },
                  { key: 'session_count', label: 'Sessions', align: 'right', sortable: true, render: (r) => <span className="font-semibold text-[#2563EB]">{r.session_count}</span> },
                  { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (r) => `${r.avg_duration_sec}s` },
                ]}
              />
            </Card>
          )}

          {/* Sessions Ledger for Behaviour, Duration, and Segmentation */}
          {['sessions', 'duration', 'product-engagement'].includes(mode) && (
            <Card title="Qualified Product Interaction Sessions" subtitle="Click any session row to inspect reader telemetry and dwell classification">
              <DataTable
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search session ID, product name, SKU, EPC, or zone..."
                rows={data.sessions.items}
                pagination={data.sessions}
                onPageChange={setPage}
                sortBy={sortBy}
                sortDir={sortDir}
                onSortChange={(col, dir) => {
                  setSortBy(col);
                  setSortDir(dir);
                }}
                onRowClick={(s) => setSelectedSession(s)}
                toolbarExtra={
                  <select
                    aria-label="Filter by engagement level"
                    value={classification}
                    onChange={(e) => setClassification(e.target.value)}
                    className="h-9 px-3 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors"
                  >
                    <option value="">All Levels</option>
                    <option value="short">Short</option>
                    <option value="medium">Medium</option>
                    <option value="long">Long</option>
                  </select>
                }
                columns={[
                  { key: 'session_code', label: 'Session ID', render: (s) => <span className="font-mono text-[12px] font-semibold text-[#2563EB]">{s.session_code}</span> },
                  {
                    key: 'product_name',
                    label: 'Product',
                    render: (s) => (
                      <div className="flex items-center gap-2.5">
                        {s.product_image_url ? (
                          <img src={s.product_image_url} alt={s.product_name} className="w-9 h-9 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                            <Shirt className="w-4 h-4" />
                          </div>
                        )}
                        <div>
                          <span className="font-medium text-[#172033] block">{s.product_name}</span>
                          <span className="text-[11px] text-[#64748B]">
                            {s.department === 'men' ? "Men's" : "Women's"} • {s.category_name || s.subcategory} • Size {s.size || s.dress_size}
                          </span>
                        </div>
                      </div>
                    ),
                  },
                  { key: 'tag_epc', label: 'Tag EPC', defaultHidden: true, render: (s) => <span className="font-mono text-[12px]">{s.tag_epc}</span> },
                  { key: 'store_name', label: 'Boutique', defaultHidden: true },
                  {
                    key: 'zone_name',
                    label: 'Store Zone',
                    render: (s) => (
                      <span className="text-[12px]">
                        {s.previous_zone_name ? `${s.previous_zone_name} → ` : ''}
                        <span className="font-medium text-[#172033]">{s.zone_name || '-'}</span>
                      </span>
                    ),
                  },
                  { key: 'duration_sec', label: 'Duration', align: 'right', sortable: true, render: (s) => `${s.duration_sec}s` },
                  { key: 'detection_count', label: 'Reads', align: 'right', sortable: true },
                  { key: 'classification', label: 'Engagement', render: (s) => <StatusBadge status={s.classification} /> },
                  { key: 'first_detected_at', label: 'Started (UTC)', sortable: true, render: (s) => <span className="text-[12px] text-[#64748B]">{s.first_detected_at?.slice(0, 19).replace('T', ' ')}</span> },
                ]}
              />
            </Card>
          )}
        </div>
      )}

      <Drawer
        open={Boolean(selectedSession)}
        onClose={() => setSelectedSession(null)}
        title={selectedSession?.product_name || 'Session Details'}
        subtitle={selectedSession?.session_code || ''}
      >
        {selectedSession && (
          <div className="space-y-4">
            {selectedSession.product_image_url && (
              <div className="flex items-center gap-4 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <img
                  src={selectedSession.product_image_url}
                  alt={selectedSession.product_name}
                  className="w-20 h-20 rounded-xl object-contain border border-[#E2E8F0] bg-white p-1 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-[#172033] truncate">{selectedSession.product_name}</div>
                  <div className="text-[12px] text-[#64748B] mt-0.5">
                    {selectedSession.department === 'men' ? "Men's Wear" : "Women's Wear"} • {selectedSession.category_name || selectedSession.subcategory} • Size {selectedSession.size || selectedSession.dress_size} • {selectedSession.color || selectedSession.dress_color}
                  </div>
                  <div className="mt-1.5">
                    <StatusBadge status={selectedSession.classification} label={`${selectedSession.duration_sec}s (${selectedSession.classification})`} />
                  </div>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 text-[13px]">
              {[
                ['Session Code', selectedSession.session_code],
                ['Collection', selectedSession.department === 'men' ? "Men's Wear" : "Women's Wear"],
                ['Category / Style', `${selectedSession.category_name || '-'} / ${selectedSession.subcategory || '-'}`],
                ['Engagement Level', selectedSession.classification],
                ['Duration', `${selectedSession.duration_sec} seconds`],
                ['Detection Count', `${selectedSession.detection_count} reads`],
                ['Size & Colour', `${selectedSession.size || selectedSession.dress_size || '-'} • ${selectedSession.color || selectedSession.dress_color || '-'}`],
                ['Tag EPC', selectedSession.tag_epc],
                ['Boutique', selectedSession.store_name || '-'],
                ['Zone', selectedSession.zone_name || '-'],
                ['Prior Zone', selectedSession.previous_zone_name || 'None'],
                ['Reader', `${selectedSession.reader_code || '-'} (${selectedSession.reader_name || ''})`],
                ['Average RSSI', selectedSession.avg_rssi !== null ? `${selectedSession.avg_rssi} dBm` : '-'],
                ['First Detected', selectedSession.first_detected_at],
                ['Last Detected', selectedSession.last_detected_at],
              ].map(([k, v]) => (
                <div key={k} className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[11px] text-[#64748B] block">{k}</span>
                  <span className="font-medium text-[#172033] break-all">{v}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Drawer>

      <DressDetailDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} />
    </div>
  );
}
