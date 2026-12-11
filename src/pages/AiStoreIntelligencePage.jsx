import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BrainCircuit,
  Clock,
  Layers,
  MapPin,
  Percent,
  RefreshCw,
  RotateCcw,
  Send,
  ShoppingBag,
  Sparkles,
  Table2,
  TrendingUp,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import {
  BiToolbar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  PageHeader,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import { ZoneHeatmapCard } from '../components/PowerBiVisuals.jsx';
import {
  ANALYTICS_COLORS,
  ChartCard,
  DonutChart,
  getCategoryBarColors,
  getZoneBarColors,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

const KPI_ICONS = {
  total_interactions: Activity,
  total_sold: ShoppingBag,
  total_tried: Sparkles,
  conversion_rate: Percent,
  return_rate: RotateCcw,
  inventory_movement: Layers,
};

const QUICK_PROMPTS = [
  'Which garments are performing best?',
  'Which products have the highest try-on but lowest conversion?',
  'Which store zones are most active?',
  'What products should be restocked?',
  'What are the predicted trends for the next 7 days?',
  'Which products are showing unusual return behaviour?',
  'What improvements should I make to increase store performance?',
];

export default function AiStoreIntelligencePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'happening';
  const { effectiveFilters } = useFilters();
  const { status: wsStatus, subscribe } = useWebSocket();

  const [datePreset, setDatePreset] = useState('30d');
  const [forecastHorizon, setForecastHorizon] = useState(7);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [viewType, setViewType] = useState('chart'); // 'chart' | 'table'
  const [selectedZone, setSelectedZone] = useState(null);

  const [data, setData] = useState(null);
  const [biWorkspace, setBiWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Ask Your Store Assistant state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState([]);

  const loadIntelligence = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const qs = buildQuery({ datePreset, startDate, endDate, forecastHorizon });
      const biQs = buildQuery({ ...effectiveFilters, datePreset, startDate, endDate });
      const [res, biRes] = await Promise.all([
        apiRequest(`/api/analytics/ai-intelligence${qs}`),
        apiRequest(`/api/analytics/bi-workspace${biQs}`).catch(() => null),
      ]);
      setData(res);
      setBiWorkspace(biRes);
      setSelectedZone((prev) => {
        if (prev && res.zoneIntelligence?.zones?.some((z) => z.id === prev.id)) {
          return res.zoneIntelligence.zones.find((z) => z.id === prev.id);
        }
        return res.zoneIntelligence?.zones?.[0] || null;
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [datePreset, startDate, endDate, forecastHorizon, effectiveFilters]);

  useEffect(() => {
    loadIntelligence(false);
  }, [loadIntelligence]);

  useEffect(() => {
    const unsub = subscribe('rfid:event', () => loadIntelligence(true));
    return () => unsub();
  }, [subscribe, loadIntelligence]);

  async function handleAsk(promptText = question) {
    const q = String(promptText || '').trim();
    if (!q) return;
    setAsking(true);
    try {
      const res = await apiRequest('/api/analytics/ai-intelligence/ask', {
        method: 'POST',
        body: { question: q, filters: { datePreset, startDate, endDate } },
      });
      setQaHistory((prev) => [{ question: q, ...res }, ...prev].slice(0, 6));
      setQuestion('');
    } catch (err) {
      setQaHistory((prev) => [{ question: q, answer: `Unable to analyze: ${err.message}` }, ...prev]);
    } finally {
      setAsking(false);
    }
  }

  const perf = data?.performance;
  const fc = data?.forecasting;
  const beh = data?.behaviour;
  const zoneIntel = data?.zoneIntelligence;

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI Store Intelligence"
        subtitle="Understand your store, predict retail trends and make smarter decisions through RFID-powered intelligence."
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-[#EAF1FF] text-[#2864DC] border-[#C7DAFC]">
            <BrainCircuit className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{wsStatus === 'connected' ? 'Live Telemetry Synced' : 'Analytical Engine Ready'}</span>
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {data?.analysisTimestamp && (
              <span className="text-[12px] text-[#718096] font-mono inline-flex items-center gap-1 mr-1">
                <Clock className="w-3.5 h-3.5 text-[#2864DC]" />
                Updated {data.analysisTimestamp.slice(0, 19).replace('T', ' ')}
              </span>
            )}
            <select
              aria-label="Analysis period"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value)}
              className="h-9 px-3 text-[13px] font-medium bg-white border border-[#E5EAF1] rounded-lg text-[#172B4D] focus:outline-none focus:border-[#2864DC] cursor-pointer"
            >
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="custom">Custom Date Range</option>
            </select>
            {datePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 px-2.5 text-[12px] bg-white border border-[#E2E8F0] rounded-lg text-[#172033]"
                />
                <span className="text-[12px] text-[#94A3B8]">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 px-2.5 text-[12px] bg-white border border-[#E2E8F0] rounded-lg text-[#172033]"
                />
              </div>
            )}
            <Button variant="primary" icon={RefreshCw} loading={refreshing} onClick={() => loadIntelligence(true)}>
              Refresh Analysis
            </Button>
          </div>
        }
      />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadIntelligence(false)} />}

      {!loading && !error && data && (
        <div className="space-y-4">
          {/* Data Sufficiency & Distinction Notice */}
          <div className="bg-white border border-[#E5EAF1] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#718096]">
            <div className="flex items-center gap-2">
              {!data.dataSufficiency.hasSufficientHistory && (
                <AlertTriangle className="w-4 h-4 text-[#D99020] shrink-0" />
              )}
              <span>{data.dataSufficiency.message}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-semibold">
              <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#15966A]">Observed</span>
              {(data.dataSufficiency.simulatedInteractionsCount || 0) > 0 && (
                <span className="px-2 py-0.5 rounded bg-[#EAF1FF] text-[#2864DC]">Simulated</span>
              )}
              <span className="px-2 py-0.5 rounded bg-[#F6F8FC] text-[#172B4D]">Calculated</span>
              <span className="px-2 py-0.5 rounded bg-[#FFFBEB] text-[#B4710E]">Predicted</span>
            </div>
          </div>

          {/* 6 Executive KPI Cards */}
          <section aria-label="AI Store Intelligence KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 items-stretch">
            {data.kpis.map((kpi) => (
              <KpiCard
                key={kpi.id}
                title={kpi.title}
                value={kpi.value}
                unit={kpi.unit}
                changePct={kpi.changePct}
                icon={KPI_ICONS[kpi.id] || Activity}
                comparisonUnavailableText="No prior baseline"
              />
            ))}
          </section>

          {/* Module Section Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-xl border border-[#E5EAF1] bg-white p-1 gap-1">
              {[
                { key: 'happening', label: '1. What Is Happening?' },
                { key: 'forecast', label: '2. What Will Happen?' },
                { key: 'zones', label: '3. Zone Intelligence' },
                { key: 'actions', label: '4. What Should I Do? & Ask AI' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSearchParams(t.key === 'happening' ? {} : { tab: t.key })}
                  className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${activeTab === t.key
                      ? 'bg-[#2864DC] text-white font-semibold'
                      : 'text-[#718096] hover:text-[#2864DC] hover:bg-[#EAF1FF]'
                    }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {activeTab === 'happening' && (
              <div className="inline-flex rounded-lg border border-[#E5EAF1] bg-white p-0.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setViewType('chart')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${viewType === 'chart' ? 'bg-[#2864DC] text-white' : 'text-[#718096]'
                    }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Charts</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewType('table')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${viewType === 'table' ? 'bg-[#2563EB] text-white' : 'text-[#64748B]'
                    }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>Tables</span>
                </button>
              </div>
            )}
          </div>

          {/* TAB 1: WHAT IS HAPPENING? */}
          {activeTab === 'happening' && (
            <div className="space-y-4">
              {viewType === 'chart' ? (
                <>
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                    <ChartCard
                      className="xl:col-span-8"
                      title="Daily RFID Interaction Trends"
                      subtitle="Actual daily garment interactions, sales, try-ons, and returns"
                    >
                      <TrendLineChart
                        labels={perf.dailyTrends.map((d) => d.date)}
                        yLabel="Sessions"
                        height={240}
                        datasets={[
                          { label: 'Interactions', data: perf.dailyTrends.map((d) => d.interactions), color: ANALYTICS_COLORS.primary, fill: true },
                          { label: 'Sold', data: perf.dailyTrends.map((d) => d.sold), color: ANALYTICS_COLORS.success, fill: false },
                          { label: 'Tried', data: perf.dailyTrends.map((d) => d.tried), color: ANALYTICS_COLORS.smartMirror, fill: false },
                        ]}
                      />
                    </ChartCard>
                    <ChartCard
                      className="xl:col-span-4"
                      title="Sold vs Tried vs Returned"
                      subtitle="Outcome distribution across qualified sessions"
                    >
                      <DonutChart
                        labels={['Sold', 'Tried', 'Returned']}
                        values={[perf.outcomeSplit.sold, perf.outcomeSplit.tried, perf.outcomeSplit.returned]}
                        colors={[ANALYTICS_COLORS.success, ANALYTICS_COLORS.primary, ANALYTICS_COLORS.error]}
                        height={240}
                      />
                    </ChartCard>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    <ChartCard title="Product Category Performance" subtitle="RFID engagement by garment category">
                      <HorizontalBarChart
                        labels={perf.categoryPerformance.slice(0, 7).map((c) => c.category_name)}
                        values={perf.categoryPerformance.slice(0, 7).map((c) => c.interactions)}
                        label="Interactions"
                        multiColor
                        colors={getCategoryBarColors(perf.categoryPerformance.slice(0, 7).map((c) => c.category_name))}
                        height={230}
                      />
                    </ChartCard>
                    <ChartCard title="Hourly Store & Fitting Room Activity" subtitle="Hourly distribution of store telemetry">
                      <VerticalBarChart
                        labels={perf.hourlyActivity.map((h) => h.label)}
                        yLabel="Sessions"
                        height={230}
                        datasets={[
                          { label: 'Store Interactions', data: perf.hourlyActivity.map((h) => h.interactions), color: ANALYTICS_COLORS.primary },
                          { label: 'Fitting Room', data: perf.hourlyActivity.map((h) => h.fitting_room_sessions), color: ANALYTICS_COLORS.smartMirror },
                        ]}
                      />
                    </ChartCard>
                  </div>
                </>
              ) : (
                <Card title="Product Engagement Rankings (Table View)" subtitle="Top 15 interacted garments with outcome breakdown">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12px]">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                          <th className="py-2 pr-3 font-semibold">Product</th>
                          <th className="py-2 pr-3 font-semibold">Category</th>
                          <th className="py-2 pr-3 font-semibold text-right">Interactions</th>
                          <th className="py-2 pr-3 font-semibold text-right">Sold</th>
                          <th className="py-2 pr-3 font-semibold text-right">Tried</th>
                          <th className="py-2 pr-3 font-semibold text-right">Returned</th>
                          <th className="py-2 font-semibold text-right">Avg Duration</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {perf.productRankings.map((p) => (
                          <tr key={p.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2 pr-3 font-medium text-[#172033]">{p.name} <span className="font-mono text-[11px] text-[#94A3B8]">{p.sku}</span></td>
                            <td className="py-2 pr-3 text-[#475569]">{p.category_name}</td>
                            <td className="py-2 pr-3 text-right font-semibold tabular-nums">{p.interactions}</td>
                            <td className="py-2 pr-3 text-right text-[#15803D] tabular-nums">{p.sold}</td>
                            <td className="py-2 pr-3 text-right text-[#2563EB] tabular-nums">{p.tried}</td>
                            <td className="py-2 pr-3 text-right text-[#B45309] tabular-nums">{p.returned}</td>
                            <td className="py-2 text-right font-mono tabular-nums">{p.avg_duration_sec}s</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              {/* Anonymous Behaviour Intelligence */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <Card title="Most Frequently Tried Garments" subtitle="Anonymous fitting-room RFID detections">
                  <div className="divide-y divide-[#F1F5F9]">
                    {beh.mostTried.map((p) => (
                      <div key={p.id} className="py-2 flex items-center justify-between text-[12px]">
                        <span className="font-medium text-[#172033] truncate pr-2">{p.name}</span>
                        <span className="font-semibold text-[#2563EB] tabular-nums shrink-0">{p.tried} tries</span>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Most Frequently Handled Garments" subtitle="Highest overall RFID rack & floor reads">
                  <div className="divide-y divide-[#F1F5F9]">
                    {beh.mostHandled.map((p) => (
                      <div key={p.id} className="py-2 flex items-center justify-between text-[12px]">
                        <span className="font-medium text-[#172033] truncate pr-2">{p.name}</span>
                        <span className="font-semibold text-[#172033] tabular-nums shrink-0">{p.interactions} reads</span>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Repeatedly Returned to Racks" subtitle="Garments returned without purchase">
                  {beh.repeatedlyReturned.length === 0 ? (
                    <EmptyState compact title="No return spikes" description="No repeated returns recorded." />
                  ) : (
                    <div className="divide-y divide-[#F1F5F9]">
                      {beh.repeatedlyReturned.map((p) => (
                        <div key={p.id} className="py-2 flex items-center justify-between text-[12px]">
                          <span className="font-medium text-[#172033] truncate pr-2">{p.name}</span>
                          <span className="font-semibold text-[#B45309] tabular-nums shrink-0">{p.returned} returns</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}

          {/* TAB 2: WHAT WILL HAPPEN? (PREDICTIVE ANALYTICS) */}
          {activeTab === 'forecast' && (
            <div className="space-y-4">
              {!data.dataSufficiency.hasSufficientHistory && (
                <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-[#B45309] text-[12.5px] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{data.dataSufficiency.message}</span>
                </div>
              )}

              {/* Forecast Horizon Selector & Historical Model Performance */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#E2E8F0] rounded-xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-[#172033]">Forecast Horizon:</span>
                  <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]">
                    {[7, 15, 30].map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setForecastHorizon(h)}
                        className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${forecastHorizon === h ? 'bg-[#2563EB] text-white font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                          }`}
                      >
                        {h} Days
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#475569]">
                  {fc.modelPerformance?.available ? (
                    <>
                      <span>Backtest MAE: <strong className="text-[#172033]">{fc.modelPerformance.mae}</strong> sessions/day</span>
                      {fc.modelPerformance.mapePct !== null && (
                        <span>MAPE: <strong className="text-[#172033]">{fc.modelPerformance.mapePct}%</strong></span>
                      )}
                      {fc.modelPerformance.directionalAccuracyPct !== null && (
                        <span>Direction Acc: <strong className="text-[#15803D]">{fc.modelPerformance.directionalAccuracyPct}%</strong></span>
                      )}
                      <span className="text-[11px] text-[#64748B]">({fc.modelPerformance.evaluatedDays}d walk-forward)</span>
                    </>
                  ) : (
                    <span className="text-[#64748B]">{fc.modelPerformance?.note || 'Backtest unavailable'}</span>
                  )}
                </div>
              </div>

              {/* Actual vs Forecast Engagement Time-Series + Fitting Room Forecast */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <ChartCard
                  className="xl:col-span-8"
                  title={`Product Engagement: Actual vs. ${forecastHorizon}-Day Forecast`}
                  subtitle="Observed/simulated historical sessions compared against projected daily engagement"
                >
                  <TrendLineChart
                    labels={(fc.engagementSeries || []).map((p) => p.date)}
                    yLabel="Sessions"
                    height={230}
                    datasets={[
                      {
                        label: (data.dataSufficiency.simulatedInteractionsCount || 0) > 0 ? 'Historical (incl. Simulated)' : 'Observed Actual',
                        data: (fc.engagementSeries || []).map((p) => p.actual),
                        color: ANALYTICS_COLORS.primary,
                        fill: true,
                      },
                      {
                        label: `Predicted (${forecastHorizon}d)`,
                        data: (fc.engagementSeries || []).map((p) => p.forecast),
                        color: ANALYTICS_COLORS.warning,
                        fill: false,
                        dashed: true,
                      },
                    ]}
                  />
                </ChartCard>

                <Card
                  className="xl:col-span-4"
                  title="Fitting-Room Utilization Forecast"
                  subtitle={`Projected fitting-room load over next ${forecastHorizon} days`}
                  action={<StatusBadge status="info" label={`${fc.fittingRoomForecast?.confidence || 'Medium'} Conf`} />}
                >
                  <div className="space-y-3 text-[12.5px]">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[11px] text-[#64748B]">Projected ({forecastHorizon}d)</div>
                        <div className="text-[22px] font-bold text-[#2563EB] tabular-nums">
                          {fc.fittingRoomForecast?.projectedTotalSessions?.toLocaleString() ?? 0}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[11px] text-[#64748B]">Daily Avg Forecast</div>
                        <div className="text-[22px] font-bold text-[#172033] tabular-nums">
                          {fc.fittingRoomForecast?.projectedDailyAvg ?? 0}
                        </div>
                      </div>
                    </div>
                    <div className="divide-y divide-[#F1F5F9]">
                      <div className="py-2 flex justify-between">
                        <span className="text-[#64748B]">Current Daily Avg</span>
                        <span className="font-semibold text-[#172033]">{fc.fittingRoomForecast?.currentDailyAvg ?? 0} sessions</span>
                      </div>
                      <div className="py-2 flex justify-between">
                        <span className="text-[#64748B]">Store Traffic Share</span>
                        <span className="font-semibold text-[#172033]">{fc.fittingRoomForecast?.utilizationSharePct ?? 0}%</span>
                      </div>
                      <div className="py-2 flex justify-between">
                        <span className="text-[#64748B]">Peak Fitting Hour</span>
                        <span className="font-semibold text-[#2563EB]">{zoneIntel?.fittingRoomUtilization?.peakHour || 'N/A'}</span>
                      </div>
                    </div>
                  </div>
                </Card>
              </div>

              {/* A. Product Engagement & Demand Forecasting */}
              <Card
                title={`Product Engagement & Demand Forecast (Next ${forecastHorizon} Days)`}
                subtitle="Time-series momentum, expected demand, days-of-cover, and confidence scoring"
                action={<StatusBadge status="warning" label="Predicted" />}
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                        <th className="py-2 pr-3 font-semibold">Product</th>
                        <th className="py-2 pr-3 font-semibold text-right">Tagged Inv</th>
                        <th className="py-2 pr-3 font-semibold text-right">Historical</th>
                        <th className="py-2 pr-3 font-semibold text-right">Pred. Engagement</th>
                        <th className="py-2 pr-3 font-semibold text-right">Pred. Demand</th>
                        <th className="py-2 pr-3 font-semibold text-right">Days Cover</th>
                        <th className="py-2 pr-3 font-semibold text-right">Trend</th>
                        <th className="py-2 pr-3 font-semibold">Confidence</th>
                        <th className="py-2 font-semibold">Suggested Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {fc.demandForecasts.slice(0, 12).map((d) => (
                        <tr key={d.productId} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 pr-3 font-medium text-[#172033]">{d.name}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{d.currentInventory}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{d.historicalEngagement}</td>
                          <td className="py-2 pr-3 text-right font-semibold text-[#172033] tabular-nums">{d.predictedEngagement}</td>
                          <td className="py-2 pr-3 text-right font-bold text-[#2563EB] tabular-nums">{d.predictedDemand}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{d.daysOfCover !== null ? `${d.daysOfCover}d` : '—'}</td>
                          <td className={`py-2 pr-3 text-right font-semibold tabular-nums ${d.trendPct >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>
                            {d.trendPct >= 0 ? `+${d.trendPct}%` : `${d.trendPct}%`}
                          </td>
                          <td className="py-2 pr-3">
                            <StatusBadge status={d.confidence === 'High' ? 'online' : d.confidence === 'Medium' ? 'info' : 'warning'} label={d.confidence} />
                          </td>
                          <td className="py-2 font-medium text-[#334155]">{d.suggestedAction}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* B. Sales Opportunity Prediction */}
                <Card
                  title="Sales Opportunity Prediction (High Try-On / Low Conversion)"
                  subtitle="Requires POS transaction correlation; try-on events are never counted as sales"
                >
                  {fc.highTryLowConversion.length === 0 ? (
                    <EmptyState compact title="Balanced conversion" description="No high-try-on conversion gaps detected." />
                  ) : (
                    <div className="divide-y divide-[#F1F5F9]">
                      {fc.highTryLowConversion.map((p) => (
                        <div key={p.id} className="py-2.5 flex items-center justify-between text-[12px]">
                          <div>
                            <div className="font-semibold text-[#172033]">{p.name}</div>
                            <div className="text-[11px] text-[#64748B]">{p.tried} try-ons • {p.sold} POS sales</div>
                          </div>
                          <StatusBadge status="warning" label={`${p.conversionPct}% conv`} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                {/* C. Inventory Replenishment Forecast */}
                <Card title="Inventory Replenishment Forecast" subtitle={`Reorder urgency & stockout risk over ${forecastHorizon}-day horizon`}>
                  <div className="space-y-3 text-[12px]">
                    {(fc.replenishmentForecasts || []).length === 0 ? (
                      <p className="text-[#64748B]">All tracked SKUs have healthy inventory cover for the selected horizon.</p>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9]">
                        {(fc.replenishmentForecasts || []).slice(0, 6).map((item) => (
                          <div key={item.productId} className="py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-[#172033] truncate">{item.name}</div>
                              <div className="text-[11px] text-[#64748B]">
                                Inv: {item.currentInventory} • Pred Demand: {item.predictedDemand} • Cover: {item.daysOfCover !== null ? `${item.daysOfCover}d` : 'N/A'}
                              </div>
                            </div>
                            <StatusBadge
                              status={item.reorderUrgency === 'Urgent' ? 'offline' : 'warning'}
                              label={item.reorderUrgency}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              </div>

              {/* D. Peak Store Activity Forecasting */}
              <ChartCard
                title="Peak Store Activity Forecast (Expected Hourly Traffic)"
                subtitle="Projected hourly store & fitting-room demand with ±25% uncertainty band"
              >
                <VerticalBarChart
                  labels={fc.hourlyForecast.map((h) => h.label)}
                  yLabel="Expected Daily Avg"
                  height={220}
                  datasets={[
                    { label: 'Expected Store Activity', data: fc.hourlyForecast.map((h) => h.expectedInteractions), color: ANALYTICS_COLORS.primary },
                    { label: 'Expected Fitting Room', data: fc.hourlyForecast.map((h) => h.expectedFittingRoom), color: ANALYTICS_COLORS.smartMirror },
                  ]}
                />
              </ChartCard>
            </div>
          )}

          {/* TAB 3: ZONE INTELLIGENCE & HEATMAP */}
          {activeTab === 'zones' && (
            <div className="space-y-4">
              <BiToolbar reportType="store_zones" showReportNav />
              {biWorkspace?.zoneHeatmap && (
                <ZoneHeatmapCard zoneHeatmap={biWorkspace.zoneHeatmap} />
              )}
              {/* Fitting-Room Utilization & Underperforming Zone Detection Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <Card title="Fitting-Room Utilization" subtitle="Try-on & fitting-room telemetry share">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[26px] font-bold text-[#2563EB] tabular-nums">
                      {zoneIntel.fittingRoomUtilization?.shareOfStorePct ?? 0}%
                    </span>
                    <span className="text-[12px] text-[#64748B]">
                      {zoneIntel.fittingRoomUtilization?.totalSessions?.toLocaleString() ?? 0} sessions
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[#64748B] mt-1">
                    Avg {zoneIntel.fittingRoomUtilization?.avgDailySessions ?? 0}/day • Peak {zoneIntel.fittingRoomUtilization?.peakHour || 'N/A'}
                  </p>
                </Card>

                <Card title="Top Performing Zone" subtitle="Highest garment interaction density">
                  {zoneIntel.mostActive ? (
                    <>
                      <div className="text-[16px] font-bold text-[#172033] truncate">{zoneIntel.mostActive.name}</div>
                      <div className="text-[12.5px] text-[#15803D] font-semibold mt-1 tabular-nums">
                        {zoneIntel.mostActive.interactions.toLocaleString()} interactions • {zoneIntel.mostActive.unique_epcs} EPCs
                      </div>
                    </>
                  ) : (
                    <span className="text-[12px] text-[#64748B]">No zone telemetry</span>
                  )}
                </Card>

                <Card title="Underperforming Zone Detection" subtitle="Zones below 50% of store median">
                  {(zoneIntel.underperformingZones || []).length === 0 ? (
                    <div className="text-[12.5px] text-[#15803D] font-medium">All active zones are performing near or above median.</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {zoneIntel.underperformingZones.slice(0, 4).map((uz) => (
                        <span key={uz.id} className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[#B45309] text-[11.5px] font-medium">
                          {uz.name} ({uz.interactions})
                        </span>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <Card
                  className="xl:col-span-7"
                  title="Store Zone Heatmap & Activity"
                  subtitle="Click any zone tile to inspect detailed RFID activity and outcomes"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {zoneIntel.zones.map((z) => {
                      const active = selectedZone?.id === z.id;
                      const bgIntensity =
                        z.intensityRatio >= 0.75
                          ? 'bg-[#DBEAFE] border-[#2563EB]'
                          : z.intensityRatio >= 0.4
                            ? 'bg-[#EFF6FF] border-[#93C5FD]'
                            : 'bg-[#F8FAFC] border-[#E2E8F0]';
                      return (
                        <button
                          key={z.id}
                          type="button"
                          onClick={() => setSelectedZone(z)}
                          className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${bgIntensity} ${active ? 'ring-2 ring-[#2563EB]' : 'hover:border-[#3B82F6]'
                            }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono text-[#64748B]">
                            <span>{z.code}</span>
                            <span>{Math.round(z.intensityRatio * 100)}% heat</span>
                          </div>
                          <div className="text-[13.5px] font-semibold text-[#172033] mt-1 truncate">{z.name}</div>
                          <div className="text-[20px] font-bold text-[#2563EB] tabular-nums mt-1.5">{z.interactions}</div>
                          <div className="flex items-center justify-between text-[11px] text-[#64748B] mt-0.5">
                            <span>{z.unique_epcs} EPCs</span>
                            {z.status === 'Underperforming' && (
                              <span className="text-[#B45309] font-medium">Low</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {zoneIntel.zoneTransitions.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-[#F1F5F9]">
                      <div className="text-[12.5px] font-semibold text-[#172033] mb-2">Product Movement Between Zones</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {zoneIntel.zoneTransitions.slice(0, 6).map((tr, i) => (
                          <div key={i} className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between text-[12px]">
                            <span className="text-[#334155] truncate">{tr.from_zone} → {tr.to_zone}</span>
                            <span className="font-bold text-[#2563EB] tabular-nums ml-2">{tr.transitions}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>

                <div className="xl:col-span-5 space-y-4">
                  <Card
                    title={selectedZone ? `${selectedZone.code} — ${selectedZone.name}` : 'Zone Details'}
                    subtitle="Selected zone RFID performance breakdown"
                    action={
                      selectedZone ? (
                        <div className="flex items-center gap-2">
                          <StatusBadge status={selectedZone.status === 'Underperforming' || selectedZone.status === 'No Activity' ? 'warning' : 'online'} label={selectedZone.status || 'Active'} />
                          <button
                            type="button"
                            onClick={() => navigate(`/bi/drill/zone/${selectedZone.id}`)}
                            className="text-[11.5px] font-semibold text-[#2864DC] hover:underline cursor-pointer"
                          >
                            Drill ↗
                          </button>
                        </div>
                      ) : null
                    }
                  >
                    {selectedZone ? (
                      <div className="space-y-3 text-[12.5px]">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                            <div className="text-[11px] text-[#64748B]">Interactions</div>
                            <div className="text-[22px] font-bold text-[#172033] tabular-nums">{selectedZone.interactions}</div>
                          </div>
                          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                            <div className="text-[11px] text-[#64748B]">Avg Duration</div>
                            <div className="text-[22px] font-bold text-[#172033] tabular-nums">{selectedZone.avg_duration_sec}s</div>
                          </div>
                        </div>
                        <div className="divide-y divide-[#F1F5F9]">
                          <div className="py-2 flex justify-between"><span className="text-[#64748B]">Sold Items</span><span className="font-semibold text-[#15803D]">{selectedZone.sold}</span></div>
                          <div className="py-2 flex justify-between"><span className="text-[#64748B]">Try-on Sessions</span><span className="font-semibold text-[#2563EB]">{selectedZone.tried}</span></div>
                          <div className="py-2 flex justify-between"><span className="text-[#64748B]">Return Sessions</span><span className="font-semibold text-[#B45309]">{selectedZone.returned}</span></div>
                          <div className="py-2 flex justify-between"><span className="text-[#64748B]">Unique Garment EPCs</span><span className="font-semibold">{selectedZone.unique_epcs}</span></div>
                        </div>
                      </div>
                    ) : (
                      <EmptyState compact title="Select a zone" description="Click any zone tile on the left." />
                    )}
                  </Card>

                  <ChartCard title="Zone Comparison (Interaction Volume)" subtitle="Click any bar to inspect Zone drill-through" onViewDetails={selectedZone ? () => navigate(`/bi/drill/zone/${selectedZone.id}`) : undefined}>
                    <HorizontalBarChart
                      labels={zoneIntel.zones.map((z) => z.name)}
                      values={zoneIntel.zones.map((z) => z.interactions)}
                      label="Interactions"
                      multiColor
                      colors={getZoneBarColors(zoneIntel.zones.map((z) => z.name))}
                      height={220}
                      onBarClick={(idx) => {
                        const z = zoneIntel.zones[idx];
                        if (z?.id) setSelectedZone(z);
                      }}
                    />
                  </ChartCard>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: WHAT SHOULD I DO? & ASK YOUR STORE */}
          {activeTab === 'actions' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Evidence-Based AI Insights */}
              <div className="xl:col-span-7 space-y-3">
                {data.insights.length === 0 ? (
                  <EmptyState compact title="No anomalies detected" description="Store telemetry is balanced for the selected period." />
                ) : (
                  data.insights.map((ins) => (
                    <Card key={ins.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          {ins.category && (
                            <span className="inline-block text-[10.5px] font-semibold uppercase tracking-wider text-[#2563EB] mb-1">
                              {ins.category}
                            </span>
                          )}
                          <h3 className="text-[14px] font-semibold text-[#172033]">{ins.title}</h3>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {ins.confidence && (
                            <StatusBadge
                              status={ins.confidence === 'High' ? 'online' : ins.confidence === 'Medium' ? 'info' : 'warning'}
                              label={`${ins.confidence} Confidence`}
                            />
                          )}
                          <StatusBadge
                            status={ins.priority === 'High' ? 'offline' : ins.priority === 'Medium' ? 'warning' : 'info'}
                            label={`${ins.priority} Priority`}
                          />
                        </div>
                      </div>
                      <div className="mt-3 space-y-1.5 text-[12px] text-[#475569]">
                        <p><strong className="text-[#172033]">Finding:</strong> {ins.finding || ins.whatHappened}</p>
                        <p><strong className="text-[#172033]">Supporting data:</strong> {ins.supportingData}</p>
                        <p><strong className="text-[#172033]">Business impact:</strong> {ins.businessImpact || ins.whyItMatters}</p>
                        <p className="pt-1 text-[#1D4ED8] font-medium inline-flex items-center gap-1">
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          <span><strong>Recommended action:</strong> {ins.recommendedAction}</span>
                        </p>
                      </div>
                    </Card>
                  ))
                )}
              </div>

              {/* Compact AI Assistant — Ask Your Store */}
              <Card
                className="xl:col-span-5"
                title="Ask Your Store"
                subtitle="Data-grounded retail intelligence assistant (answers strictly from RetailPulse telemetry)"
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAsk(question);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask about garments, zones, restocks, or forecasts..."
                    className="flex-1 h-9 px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[12.5px] text-[#172033] focus:outline-none focus:border-[#2563EB]"
                  />
                  <Button type="submit" variant="primary" size="sm" icon={Send} loading={asking}>
                    Ask
                  </Button>
                </form>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handleAsk(p)}
                      className="px-2.5 py-1 rounded-full bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] text-[11px] text-[#334155] hover:text-[#1D4ED8] transition-colors cursor-pointer text-left"
                    >
                      {p}
                    </button>
                  ))}
                </div>

                {qaHistory.length > 0 && (
                  <div className="mt-4 space-y-3 max-h-[420px] overflow-y-auto pr-1">
                    {qaHistory.map((item, idx) => (
                      <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-[12px]">
                        <div className="font-semibold text-[#172033]">Q: {item.question}</div>
                        <div className="text-[#334155] leading-relaxed">{item.answer}</div>
                        {item.supportingTable && (
                          <div className="overflow-x-auto bg-white rounded-lg border border-[#E2E8F0] p-2">
                            <table className="w-full text-left text-[11px]">
                              <thead>
                                <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                                  {item.supportingTable.columns.map((c) => (
                                    <th key={c} className="py-1 pr-2 font-semibold">{c}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#F1F5F9]">
                                {item.supportingTable.rows.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {row.map((cell, cIdx) => (
                                      <td key={cIdx} className="py-1 pr-2 text-[#172033]">{cell}</td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
