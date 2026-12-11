import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Clock,
  Info,
  Layers,
  Navigation,
  Radio,
  Repeat,
  Shirt,
  Table2,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import { DEPARTMENT_LABELS, DEPARTMENT_SHORT_LABELS } from '../utils/catalogueTaxonomy.js';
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
  ANALYTICS_COLORS,
  CHART_PALETTE,
  ChartCard,
  DonutChart,
  getCategoryBarColors,
  getDistinctSeriesColors,
  getDurationBandColors,
  getEngagementColorArray,
  getSizeBarColors,
  HOUR_DAYPART_COLOR,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

function BehaviourKpiCard({ title, value, unit, context, icon: Icon }) {
  const formatted =
    value === null || value === undefined || value === ''
      ? 'N/A'
      : typeof value === 'number'
        ? value.toLocaleString()
        : value;

  return (
    <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 flex flex-col justify-between min-w-0">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12px] font-medium text-[#64748B] leading-tight" title={title}>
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
        {unit && formatted !== 'N/A' && <span className="text-[12px] font-medium text-[#64748B] shrink-0">{unit}</span>}
      </div>
      {context && (
        <p className="mt-2 text-[11px] text-[#64748B] truncate" title={context}>
          {context}
        </p>
      )}
    </div>
  );
}

function SessionDetailDrawer({ session, onClose }) {
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    if (!session?.id) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoadingDetail(true);
    apiRequest(`/api/analytics/sessions/${session.id}`)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [session?.id]);

  const activeSession = detail?.session || session;
  const timeline = detail?.timeline || [];
  const signalLossEvents = detail?.signalLossEvents || [];

  return (
    <Drawer
      open={Boolean(session)}
      onClose={onClose}
      width="max-w-2xl"
      title={activeSession?.product_name || 'Session Details'}
      subtitle={activeSession?.session_code ? `Session ${activeSession.session_code}` : ''}
    >
      {activeSession && (
        <div className="space-y-4">
          {/* Privacy & Identity Header Banner */}
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {activeSession.product_image_url ? (
                <img
                  src={activeSession.product_image_url}
                  alt={activeSession.product_name}
                  className="w-12 h-12 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                  <Shirt className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#172033] truncate">{activeSession.product_name}</div>
                <div className="text-[12px] text-[#64748B] truncate">
                  {activeSession.product_sku ? `${activeSession.product_sku} · ` : ''}
                  {DEPARTMENT_SHORT_LABELS[activeSession.department] || activeSession.department} · {activeSession.category_name || activeSession.subcategory || '-'} · Size {activeSession.size || activeSession.dress_size || '-'} · {activeSession.color || activeSession.dress_color || '-'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <StatusBadge status={(activeSession.outcome || 'UNCLASSIFIED').toLowerCase()} label={activeSession.outcome || 'UNCLASSIFIED'} />
              <StatusBadge status={activeSession.classification} label={`${activeSession.duration_sec}s (${activeSession.classification})`} />
            </div>
          </div>

          {/* Core Session Metadata */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[12.5px]">
            <div className="p-3 rounded-lg bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Store & Zone</span>
              <span className="font-semibold text-[#172033] block truncate" title={`${activeSession.store_name || '-'} — ${activeSession.zone_name || '-'}`}>
                {activeSession.store_code || activeSession.store_name || '-'}
              </span>
              <span className="text-[11.5px] text-[#475569] block truncate">
                {activeSession.previous_zone_name ? `${activeSession.previous_zone_name} → ` : ''}
                {activeSession.zone_name || '-'}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Reads & Duration</span>
              <span className="font-semibold text-[#2563EB] tabular-nums">{activeSession.detection_count} reads</span>
              <span className="text-[11.5px] text-[#475569] block tabular-nums">
                {activeSession.duration_sec}s dwell {activeSession.avg_rssi !== null && activeSession.avg_rssi !== undefined ? `· ${activeSession.avg_rssi} dBm` : ''}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-white border border-[#E2E8F0] col-span-2 sm:col-span-1">
              <span className="text-[11px] text-[#64748B] block">Source & Reader</span>
              <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                <StatusBadge
                  status={activeSession.pipeline === 'physical' ? 'online' : 'simulated'}
                  label={activeSession.pipeline === 'physical' ? 'PHYSICAL' : 'SIMULATED'}
                />
                <span className="font-mono text-[11px] text-[#475569]">{activeSession.reader_code || '-'}</span>
              </div>
              <span className="text-[11px] font-mono text-[#64748B] block mt-1 truncate" title={activeSession.tag_epc}>
                EPC: {activeSession.tag_epc || '-'}
              </span>
            </div>
          </div>

          {/* Outcome Evidence */}
          <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12.5px] font-semibold text-[#172033]">Outcome Evidence</h4>
              <StatusBadge status={(activeSession.outcome || 'UNCLASSIFIED').toLowerCase()} label={activeSession.outcome || 'UNCLASSIFIED'} />
            </div>
            <p className="text-[12px] text-[#475569] leading-relaxed">
              {activeSession.outcome_reason || 'Classified from observed RFID zone detections and configured business rules.'}
            </p>
            {activeSession.pos_ref && (
              <div className="text-[11.5px] text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                POS Confirmation: <span className="font-mono font-semibold">{activeSession.pos_ref}</span>
                {activeSession.pos_purchased_at ? ` at ${String(activeSession.pos_purchased_at).replace('T', ' ').slice(0, 19)} UTC` : ''}
              </div>
            )}
            {(activeSession.inferred_signal_loss_start_at || activeSession.signal_loss_confirmed_at || signalLossEvents.length > 0) && (
              <div className="text-[11.5px] text-[#B45309] bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 space-y-0.5">
                <div>Last Successful Read: <span className="font-mono">{activeSession.last_successful_detection_at || activeSession.last_detected_at}</span></div>
                {activeSession.inferred_signal_loss_start_at && (
                  <div>Inferred Signal-Loss Start: <span className="font-mono">{activeSession.inferred_signal_loss_start_at}</span></div>
                )}
                {activeSession.signal_loss_confirmed_at && (
                  <div>Signal-Loss Confirmed: <span className="font-mono">{activeSession.signal_loss_confirmed_at}</span></div>
                )}
              </div>
            )}
          </div>

          {/* Chronological RFID Event Timeline */}
          <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0]">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h4 className="text-[12.5px] font-semibold text-[#172033]">RFID Event Timeline</h4>
              <span className="text-[11px] text-[#64748B] tabular-nums">
                {loadingDetail ? 'Loading reads...' : `${timeline.length || activeSession.detection_count} events`}
              </span>
            </div>

            {timeline.length > 0 ? (
              <div className="max-h-56 overflow-y-auto divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg">
                {timeline.map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3 text-[12px]">
                    <div className="min-w-0">
                      <div className="font-medium text-[#172033] truncate">
                        {ev.zone_code ? `${ev.zone_code} · ${ev.zone_name}` : (ev.zone_name || 'Unknown Zone')}
                      </div>
                      <div className="text-[11px] text-[#64748B] font-mono">
                        {String(ev.event_timestamp || '').replace('T', ' ').slice(0, 19)} · {ev.reader_code} (Ant {ev.antenna_port || 1})
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-2">
                      {ev.rssi !== null && ev.rssi !== undefined && (
                        <span className="text-[11px] font-mono text-[#64748B]">{ev.rssi} dBm</span>
                      )}
                      <StatusBadge status={ev.status} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[12px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 space-y-1">
                <div>First Detected: <span className="font-mono text-[#172033]">{activeSession.first_detected_at}</span></div>
                <div>Last Detected: <span className="font-mono text-[#172033]">{activeSession.last_detected_at}</span></div>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#64748B] flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
            Privacy notice: Analytics evaluate tagged garment EPC reads only and do not identify individual shoppers.
          </p>
        </div>
      )}
    </Drawer>
  );
}

export default function InteractionAnalyticsPage({ mode = 'overview' }) {
  const { filters } = useFilters();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [prefsData, setPrefsData] = useState(null);
  const [zonesData, setZonesData] = useState(null);
  const [biData, setBiData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => (mode === 'sessions' ? 10 : 20));
  const [search, setSearch] = useState('');
  const [classification, setClassification] = useState('');
  const [outcome, setOutcome] = useState(() => searchParams.get('outcome') || '');
  const [sortBy, setSortBy] = useState('first_detected_at');
  const [sortDir, setSortDir] = useState('DESC');
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedProductId, setSelectedProductId] = useState(null);

  // Shopping Behaviour Zone Browsing controls
  const [zoneView, setZoneView] = useState('chart');

  useEffect(() => {
    const paramOutcome = searchParams.get('outcome') || '';
    setOutcome(paramOutcome);
  }, [searchParams]);

  useEffect(() => {
    setPageSize(mode === 'sessions' ? 10 : 20);
  }, [mode]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery({
        ...filters,
        page,
        pageSize,
        search,
        classification,
        outcome,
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
  }, [filters, mode, page, pageSize, search, classification, outcome, sortBy, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [filters, search, classification, outcome, pageSize, mode]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const titles = {
    overview: {
      title: 'Product Engagement',
      subtitle: 'Garment interaction frequency, daily session velocity, and qualified reads vs raw tag pings.',
    },
    preferences: {
      title: 'Product Preferences',
      subtitle: "Most interacted Men's & Women's garments, colours, sizes, and garment styles.",
    },
    duration: {
      title: 'Interaction Duration',
      subtitle: 'Average, median, and sustained interaction duration distributions across garments.',
    },
    sessions: {
      title: 'Shopping Behaviour',
      subtitle: 'Understand garment handling patterns, fitting-room outcomes, zone activity and interaction sessions.',
    },
    repeat: {
      title: 'Repeat Engagement',
      subtitle: 'Garments generating multiple qualified interaction sessions within the selected period.',
    },
    'product-engagement': {
      title: 'Engagement Segmentation',
      subtitle: 'Classify garment interaction sessions into Short, Medium, and Long engagement levels.',
    },
    funnel: {
      title: 'Product Journey',
      subtitle: 'Supported garment movement across logical RFID zones Z01–Z06 and evidence-based outcomes.',
    },
    'visit-trends': {
      title: 'Product Engagement Trends',
      subtitle: 'Daily qualified product sessions and distinct active garment EPCs over time.',
    },
  }[mode] || { title: 'Product Interactions', subtitle: '' };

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

  const activeZones = useMemo(() => {
    const raw = (zonesData?.zones || []).filter((z) => z.sessions > 0);
    const list = raw.length > 0 ? raw : (zonesData?.zones || []);
    return [...list].sort((a, b) => b.sessions - a.sessions || String(a.code).localeCompare(String(b.code)));
  }, [zonesData?.zones]);

  // Dedicated Clean Redesign for Product Interactions -> Shopping Behaviour (mode === 'sessions')
  if (mode === 'sessions') {
    const tzLabel = biData?.timezone?.label || biData?.timezone?.primaryTimezone || 'Store Local Time';
    const topZoneBars = activeZones.slice(0, 8);

    return (
      <div className="space-y-5">
        <SectionTabs section="product_interactions" />

        <PageHeader
          title={titles.title}
          subtitle={titles.subtitle}
          actions={
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-[12px] text-[#475569]">
              <Clock className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>{tzLabel}</span>
            </span>
          }
        />

        <FilterBar collapsibleAdvanced compact showDataSourceInPrimary clearLabel="Clear all" />

        {loading && !data && <LoadingState message="Loading shopping behaviour analytics..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {data && (
          <div className="space-y-5">
            {/* 4 Compact Enterprise KPI Cards */}
            <section aria-label="Shopping behaviour KPIs" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              <BehaviourKpiCard
                title="Qualified Sessions"
                value={data.metrics.totalSessions}
                unit="sessions"
                context={`${data.metrics.totalDetections.toLocaleString()} raw reads · ${data.rules.inactivityTimeoutSec}s timeout`}
                icon={Layers}
              />
              <BehaviourKpiCard
                title="Average Interaction Duration"
                value={data.metrics.avgDurationSec}
                unit="sec"
                context={
                  data.metrics.totalSessions > 0
                    ? `Median ${data.metrics.medianDurationSec}s · Max ${data.metrics.maxDurationSec}s`
                    : 'No qualifying sessions'
                }
                icon={Clock}
              />
              <BehaviourKpiCard
                title="Repeat Engagement Rate"
                value={data.metrics.repeatInteractionRate}
                unit="%"
                context={
                  data.metrics.repeatDenominator > 0
                    ? `${data.metrics.repeatNumerator} of ${data.metrics.repeatDenominator} active SKUs`
                    : 'No interacted products'
                }
                icon={Repeat}
              />
              <BehaviourKpiCard
                title="Interactions Per Hour"
                value={data.metrics.interactionsPerHour}
                unit="/ hr"
                context={`${data.metrics.longCount} deep engagement (> ${data.rules.mediumMaxSec}s)`}
                icon={Activity}
              />
            </section>

            {/* Dual Analytical Row: Hourly Activity & Zone Browsing Activity */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-6 min-w-0">
                <ChartCard
                  title="Hourly Garment Activity"
                  subtitle={`Qualified sessions by hour of day (${tzLabel})`}
                  exportLabels={(biData?.peakHours || []).map((h) => h.label)}
                  exportDatasets={[{ label: 'Sessions', data: (biData?.peakHours || []).map((h) => h.sessions) }]}
                >
                  <VerticalBarChart
                    labels={(biData?.peakHours || []).map((h) => h.label)}
                    yLabel="Sessions"
                    height={230}
                    datasets={[
                      {
                        label: `Sessions (${biData?.timezone?.shortLabel || 'Local'})`,
                        data: (biData?.peakHours || []).map((h) => h.sessions),
                        colors: (biData?.peakHours || []).map((h) => HOUR_DAYPART_COLOR(h.hour)),
                      },
                    ]}
                  />
                </ChartCard>
              </div>

              <div className="xl:col-span-6 min-w-0">
                <ChartCard
                  title="Zone Browsing Activity"
                  subtitle="Sorted by qualified sessions with store identification and mean dwell"
                  exportLabels={topZoneBars.map((z) => `${z.code} · ${z.name} (${z.store_code})`)}
                  exportDatasets={[
                    { label: 'Sessions', data: topZoneBars.map((z) => z.sessions) },
                    { label: 'Avg Duration (s)', data: topZoneBars.map((z) => z.avg_duration_sec) },
                  ]}
                  action={
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]" role="group" aria-label="Zone view switcher">
                        <button
                          type="button"
                          onClick={() => setZoneView('chart')}
                          aria-pressed={zoneView === 'chart'}
                          className={`px-2 py-1 rounded-md font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${zoneView === 'chart' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#172033]'
                            }`}
                        >
                          <BarChart3 className="w-3 h-3" aria-hidden="true" />
                          <span>Chart</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setZoneView('table')}
                          aria-pressed={zoneView === 'table'}
                          className={`px-2 py-1 rounded-md font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${zoneView === 'table' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#172033]'
                            }`}
                        >
                          <Table2 className="w-3 h-3" aria-hidden="true" />
                          <span>Table</span>
                        </button>
                      </div>
                    </div>
                  }
                >
                  {activeZones.length === 0 ? (
                    <EmptyState compact title="No zone browsing data" description="No qualified sessions matched the active filters." />
                  ) : zoneView === 'chart' ? (
                    <div className="space-y-2.5">
                      <HorizontalBarChart
                        labels={topZoneBars.map((z) => `${z.code} · ${z.name} (${z.store_code})`)}
                        values={topZoneBars.map((z) => z.sessions)}
                        label="Sessions"
                        color="#2563EB"
                        height={224}
                        tooltipMeta={topZoneBars.map((z) => `${z.avg_duration_sec}s avg · ${z.engagementSharePct}% share`)}
                      />
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-2 border-t border-[#F1F5F9]">
                        {topZoneBars.slice(0, 4).map((z) => (
                          <div key={z.id} className="px-2 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] min-w-0">
                            <div className="text-[11px] font-medium text-[#172033] truncate" title={`${z.name} (${z.store_name})`}>
                              {z.code} ({z.store_code})
                            </div>
                            <div className="text-[11px] text-[#64748B] tabular-nums">
                              <strong className="text-[#2563EB]">{z.sessions}</strong> · {z.avg_duration_sec}s avg
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[230px] border border-[#E2E8F0] rounded-lg">
                      <table className="w-full text-left border-collapse text-[12px]">
                        <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Zone</th>
                            <th className="px-3 py-2 font-semibold">Store</th>
                            <th className="px-3 py-2 font-semibold text-right">Sessions</th>
                            <th className="px-3 py-2 font-semibold text-right">Avg Dwell</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {activeZones.map((z) => (
                            <tr key={z.id} className="hover:bg-[#F8FAFC]">
                              <td className="px-3 py-1.5 font-medium text-[#172033]">
                                <span className="font-mono text-[11px] text-[#64748B] mr-1">{z.code}</span>
                                {z.name}
                              </td>
                              <td className="px-3 py-1.5 text-[#475569]">{z.store_code}</td>
                              <td className="px-3 py-1.5 text-right font-semibold text-[#2563EB] tabular-nums">{z.sessions}</td>
                              <td className="px-3 py-1.5 text-right text-[#475569] tabular-nums">{z.avg_duration_sec}s</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </ChartCard>
              </div>
            </div>

            {/* Qualified Product Interaction Sessions (Compact Enterprise DataTable) */}
            <Card
              title="Qualified Product Interaction Sessions"
              subtitle="Click any session row to inspect event timeline, outcome evidence and RFID reader telemetry"
            >
              <DataTable
                compact
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search session ID, product, SKU, EPC, or zone..."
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
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter by outcome"
                      value={outcome}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOutcome(val);
                        const next = new URLSearchParams(searchParams);
                        if (val) next.set('outcome', val);
                        else next.delete('outcome');
                        setSearchParams(next, { replace: true });
                      }}
                      className="h-9 max-w-full min-w-0 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
                    >
                      <option value="">All Outcomes</option>
                      <option value="SOLD">SOLD (POS Confirmed)</option>
                      <option value="TRIED">TRIED (Fitting Room)</option>
                      <option value="RETURNED">RETURNED (Back to Rack)</option>
                      <option value="UNCLASSIFIED">UNCLASSIFIED</option>
                    </select>

                    <select
                      aria-label="Filter by engagement level"
                      value={classification}
                      onChange={(e) => setClassification(e.target.value)}
                      className="h-9 max-w-full min-w-0 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
                    >
                      <option value="">All Engagement Depth</option>
                      <option value="short">Short</option>
                      <option value="medium">Medium</option>
                      <option value="long">Long</option>
                    </select>

                    <select
                      aria-label="Rows per page"
                      value={pageSize}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      className="h-9 max-w-full min-w-0 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
                    >
                      <option value={10}>10 / page</option>
                      <option value={20}>20 / page</option>
                      <option value={25}>25 / page</option>
                    </select>
                  </div>
                }
                columns={[
                  {
                    key: 'session_code',
                    label: 'Session ID',
                    render: (s) => (
                      <span className="font-mono text-[12px] font-semibold text-[#2563EB] whitespace-nowrap">
                        {s.session_code}
                      </span>
                    ),
                  },
                  {
                    key: 'product_name',
                    label: 'Product',
                    render: (s) => (
                      <div className="min-w-0 max-w-[175px]" title={`${s.product_name} (${s.product_sku || ''})`}>
                        <div className="font-medium text-[#172033] truncate">{s.product_name}</div>
                        <div className="text-[11px] text-[#64748B] truncate">
                          {s.product_sku || '-'} · {s.size || s.dress_size || '-'}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: 'store_name',
                    label: 'Store',
                    render: (s) => (
                      <span className="text-[12px] text-[#475569] whitespace-nowrap" title={s.store_name || '-'}>
                        {s.store_code || s.store_name || '-'}
                      </span>
                    ),
                  },
                  {
                    key: 'zone_name',
                    label: 'Zone',
                    render: (s) => {
                      const label = s.previous_zone_name
                        ? `${s.previous_zone_name} → ${s.zone_name || '-'}`
                        : (s.zone_name || '-');
                      return (
                        <span className="block max-w-[140px] truncate text-[12px] text-[#172033]" title={label}>
                          {label}
                        </span>
                      );
                    },
                  },
                  {
                    key: 'duration_sec',
                    label: 'Duration',
                    align: 'right',
                    sortable: true,
                    render: (s) => <span className="whitespace-nowrap">{s.duration_sec}s</span>,
                  },
                  {
                    key: 'detection_count',
                    label: 'Reads',
                    align: 'right',
                    sortable: true,
                  },
                  {
                    key: 'outcome',
                    label: 'Outcome',
                    render: (s) => <StatusBadge status={(s.outcome || 'UNCLASSIFIED').toLowerCase()} label={s.outcome || 'UNCLASSIFIED'} />,
                  },
                  {
                    key: 'classification',
                    label: 'Depth',
                    render: (s) => <StatusBadge status={s.classification} />,
                  },
                  {
                    key: 'first_detected_at',
                    label: 'Start Time',
                    sortable: true,
                    render: (s) => (
                      <span className="text-[12px] text-[#64748B] whitespace-nowrap font-mono">
                        {s.first_detected_at?.slice(0, 16).replace('T', ' ')}
                      </span>
                    ),
                  },
                  { key: 'tag_epc', label: 'Tag EPC', defaultHidden: true, render: (s) => <span className="font-mono text-[12px]">{s.tag_epc}</span> },
                ]}
              />
            </Card>
          </div>
        )}

        <SessionDetailDrawer session={selectedSession} onClose={() => setSelectedSession(null)} />
        <DressDetailDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionTabs section="product_interactions" />
      <PageHeader title={titles.title} subtitle={titles.subtitle} />
      <FilterBar collapsibleAdvanced compact showDataSourceInPrimary />

      {loading && <LoadingState message="Analyzing garment interaction telemetry..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* 4 Essential Product Interactions KPIs */}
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
              value={
                data.metrics.avgDurationSec !== null && data.metrics.avgDurationSec !== undefined
                  ? `${data.metrics.avgDurationSec}s / ${data.metrics.medianDurationSec}s`
                  : null
              }
              subValue={data.metrics.totalSessions > 0 ? `Max session: ${data.metrics.maxDurationSec}s` : 'No qualifying sessions'}
              tooltip="Mean and median elapsed seconds between first and last valid tag read (N/A when zero sessions)."
              icon={Clock}
            />
            <KpiCard
              title="Repeat Engagement Rate"
              value={data.metrics.repeatInteractionRate}
              unit="%"
              subValue={
                data.metrics.repeatDenominator > 0
                  ? `${data.metrics.repeatNumerator} of ${data.metrics.repeatDenominator} active SKUs`
                  : 'No interacted products'
              }
              tooltip="Percentage of interacted products with >1 qualified session in period (N/A when denominator is zero)."
              icon={Repeat}
            />
            <KpiCard
              title="Interactions / Hour"
              value={data.metrics.interactionsPerHour}
              unit="sessions/hr"
              subValue={`${data.metrics.longCount} deep engagement (> ${data.rules.mediumMaxSec}s)`}
              tooltip="Qualified interaction sessions divided by total hours in the active date window."
              icon={Radio}
            />
          </div>

          {/* 1. Product Engagement */}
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
                    { label: 'Qualified Sessions', data: data.dailyTrends.map((d) => d.sessions), color: ANALYTICS_COLORS.primary, fill: true },
                    { label: 'Distinct Active Tags', data: data.dailyTrends.map((d) => d.active_tags), color: ANALYTICS_COLORS.smartMirror },
                  ]}
                />
              </ChartCard>
            </div>
          )}

          {/* 2. Product Preferences */}
          {mode === 'preferences' && prefsData && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartCard
                  title="Most Interacted Garments"
                  subtitle="Click any bar to inspect SKU attributes and RFID zone breakdown"
                  exportLabels={topPrefProducts.map((p) => p.name)}
                  exportDatasets={[{ label: 'Sessions', data: topPrefProducts.map((p) => p.sessions) }]}
                >
                  <HorizontalBarChart
                    labels={topPrefProducts.map((p) => p.name)}
                    values={topPrefProducts.map((p) => p.sessions)}
                    label="Sessions"
                    multiColor
                    colors={getDistinctSeriesColors(topPrefProducts.map((p) => p.name))}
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
                    labels={topCategories.map((c) => c.department ? `${DEPARTMENT_SHORT_LABELS[c.department] || c.department} • ${c.label}` : c.label)}
                    values={topCategories.map((c) => c.sessions)}
                    label="Sessions"
                    multiColor
                    colors={getCategoryBarColors(topCategories.map((c) => c.label))}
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
                    datasets={[{ label: 'Sessions', data: sizes.map((s) => s.sessions), colors: getSizeBarColors(sizes.map((s) => s.label)) }]}
                  />
                </ChartCard>

                <ChartCard
                  title="Colour Preferences"
                  subtitle="Share of product interaction sessions by garment colour"
                  exportLabels={topColors.map((c) => c.label)}
                  exportDatasets={[{ label: 'Sessions', data: topColors.map((c) => c.sessions) }]}
                >
                  <DonutChart
                    labels={topColors.map((c) => c.label)}
                    values={topColors.map((c) => c.sessions)}
                    colors={getEngagementColorArray(topColors.map((c) => c.label))}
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
                    colors: getDurationBandColors(['Short', 'Medium', 'Long']),
                  },
                ]}
              />
            </ChartCard>
          )}

          {/* 7. Product Journey Analysis */}
          {mode === 'funnel' && (
            <div className="space-y-6">
              <Card
                title="Garment Engagement & Zone Journey Funnel"
                subtitle="Distinguishes observed RFID garment detections from unverified POS checkout stages"
              >
                <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl px-4 py-3 mb-4 flex items-start gap-2.5 text-[12px] text-[#172033]">
                  <Info className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                  <span>
                    RFID infrastructure measures aggregated garment handling and zone transitions across readers. It does not track individual shopper identities, and POS conversion stays unmarked until POS checkout data is connected.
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
                  compact
                  rows={zonesData?.transitions || []}
                  emptyTitle="No zone transitions recorded"
                  emptyDescription="Cross-zone movement appears when tagged garments are carried between instrumented zones."
                  columns={[
                    { key: 'store_name', label: 'Store', sortable: true },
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
                compact
                rows={data.repeatProducts}
                columns={[
                  { key: 'sku', label: 'SKU', render: (r) => <span className="font-mono text-[12px]">{r.sku}</span> },
                  {
                    key: 'name',
                    label: 'Product',
                    sortable: true,
                    render: (r) => (
                      <span className="font-medium text-[#172033] truncate block max-w-[240px]" title={r.name}>
                        {r.name}
                      </span>
                    ),
                  },
                  { key: 'department', label: 'Collection', render: (r) => <StatusBadge status={r.department === 'men' || r.department === 'boys' ? 'info' : 'success'} label={DEPARTMENT_LABELS[r.department] || r.department} /> },
                  { key: 'category_name', label: 'Category', render: (r) => r.category_name || r.subcategory || '-' },
                  { key: 'size', label: 'Size', render: (r) => r.size || r.dress_size || '-' },
                  { key: 'color', label: 'Colour', render: (r) => r.color || r.dress_color || '-' },
                  { key: 'session_count', label: 'Sessions', align: 'right', sortable: true, render: (r) => <span className="font-semibold text-[#2563EB]">{r.session_count}</span> },
                  { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (r) => `${r.avg_duration_sec}s` },
                ]}
              />
            </Card>
          )}

          {/* Sessions Ledger for Duration & Engagement Segmentation */}
          {['duration', 'product-engagement'].includes(mode) && (
            <Card title="Qualified Product Interaction Sessions" subtitle="Click any session row to inspect event timeline and dwell classification">
              <DataTable
                compact
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search session ID, product, SKU, EPC, or zone..."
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
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter by outcome"
                      value={outcome}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOutcome(val);
                        const next = new URLSearchParams(searchParams);
                        if (val) next.set('outcome', val);
                        else next.delete('outcome');
                        setSearchParams(next, { replace: true });
                      }}
                      className="h-9 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors"
                    >
                      <option value="">All Outcomes</option>
                      <option value="SOLD">SOLD (POS Confirmed)</option>
                      <option value="TRIED">TRIED (Fitting Room)</option>
                      <option value="RETURNED">RETURNED (Back to Rack)</option>
                      <option value="UNCLASSIFIED">UNCLASSIFIED</option>
                    </select>
                    <select
                      aria-label="Filter by engagement level"
                      value={classification}
                      onChange={(e) => setClassification(e.target.value)}
                      className="h-9 px-2.5 text-[12px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors"
                    >
                      <option value="">All Levels</option>
                      <option value="short">Short</option>
                      <option value="medium">Medium</option>
                      <option value="long">Long</option>
                    </select>
                  </div>
                }
                columns={[
                  { key: 'session_code', label: 'Session ID', render: (s) => <span className="font-mono text-[12px] font-semibold text-[#2563EB] whitespace-nowrap">{s.session_code}</span> },
                  {
                    key: 'product_name',
                    label: 'Product',
                    render: (s) => (
                      <div className="min-w-0 max-w-[220px]" title={s.product_name}>
                        <span className="font-medium text-[#172033] truncate block">{s.product_name}</span>
                        <span className="text-[11px] text-[#64748B] truncate block">
                          {s.product_sku || '-'} · {s.size || s.dress_size || '-'}
                        </span>
                      </div>
                    ),
                  },
                  { key: 'store_name', label: 'Store', render: (s) => <span className="whitespace-nowrap">{s.store_code || s.store_name || '-'}</span> },
                  {
                    key: 'zone_name',
                    label: 'Zone',
                    render: (s) => (
                      <span className="text-[12px] truncate block max-w-[180px]" title={s.zone_name || '-'}>
                        {s.previous_zone_name ? `${s.previous_zone_name} → ` : ''}
                        <span className="font-medium text-[#172033]">{s.zone_name || '-'}</span>
                      </span>
                    ),
                  },
                  { key: 'duration_sec', label: 'Duration', align: 'right', sortable: true, render: (s) => `${s.duration_sec}s` },
                  { key: 'detection_count', label: 'Reads', align: 'right', sortable: true },
                  { key: 'outcome', label: 'Outcome', render: (s) => <StatusBadge status={(s.outcome || 'UNCLASSIFIED').toLowerCase()} label={s.outcome || 'UNCLASSIFIED'} /> },
                  { key: 'classification', label: 'Engagement Depth', render: (s) => <StatusBadge status={s.classification} /> },
                  { key: 'first_detected_at', label: 'Start Time', sortable: true, render: (s) => <span className="text-[12px] text-[#64748B] whitespace-nowrap font-mono">{s.first_detected_at?.slice(0, 16).replace('T', ' ')}</span> },
                ]}
              />
            </Card>
          )}
        </div>
      )}

      <SessionDetailDrawer session={selectedSession} onClose={() => setSelectedSession(null)} />
      <DressDetailDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} />
    </div>
  );
}
