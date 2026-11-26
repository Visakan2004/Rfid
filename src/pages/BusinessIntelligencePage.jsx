import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
} from '../components/ui.jsx';
import { ChartCard, HOUR_DAYPART_COLOR, TrendLineChart, VerticalBarChart } from '../components/Charts.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function BusinessIntelligencePage({ mode = 'peak-hours' }) {
  const { filters } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [granularity, setGranularity] = useState(
    ['daily', 'weekly', 'monthly'].includes(mode) ? mode : 'daily'
  );

  useEffect(() => {
    if (['daily', 'weekly', 'monthly'].includes(mode)) {
      setGranularity(mode);
    }
  }, [mode]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/api/analytics/business-intelligence${buildQuery(filters)}`);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const matrixMap = new Map();
  let maxCell = 1;
  if (data?.timeOfDayMatrix) {
    for (const cell of data.timeOfDayMatrix) {
      matrixMap.set(`${cell.dow}-${cell.hour}`, cell.sessions);
      if (cell.sessions > maxCell) maxCell = cell.sessions;
    }
  }

  const meta = {
    'peak-hours': { title: 'Peak Fashion Interaction Hours', subtitle: 'Identify busiest shopping hours across morning, afternoon, and evening.' },
    daily: { title: 'Fashion Engagement Trends', subtitle: "Analyze daily, weekly, and monthly Men's & Women's interaction trajectories." },
    weekly: { title: 'Weekly Fashion Trends', subtitle: 'ISO week aggregation of qualified product interaction sessions.' },
    monthly: { title: 'Monthly Fashion Trends', subtitle: 'Calendar month fashion engagement performance.' },
    comparative: { title: 'Boutique Comparison', subtitle: 'Benchmark fashion engagement volume and duration across store locations.' },
    insights: { title: 'Fashion Engagement Insights', subtitle: "Automated analytical takeaways calculated from Men's & Women's RFID telemetry." },
  }[mode] || { title: 'Fashion Analytics', subtitle: '' };

  const activeTrend = data?.trends?.[granularity] || [];

  return (
    <div className="space-y-6">
      <SectionTabs section="store_analytics" />
      <PageHeader title={meta.title} subtitle={meta.subtitle} />
      <FilterBar />

      {loading && <LoadingState message="Calculating fashion analytics..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {(mode === 'peak-hours' || mode === 'insights') && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <ChartCard
                  className="lg:col-span-2"
                  title="Hourly Fashion Interaction Distribution (UTC)"
                  subtitle="Qualified product sessions across each hour of the day"
                  exportLabels={data.peakHours.map((h) => h.label)}
                  exportDatasets={[{ label: 'Fashion Sessions', data: data.peakHours.map((h) => h.sessions) }]}
                >
                  <VerticalBarChart
                    labels={data.peakHours.map((h) => h.label)}
                    yLabel="Fashion Sessions"
                    datasets={[
                      {
                        label: 'Fashion Sessions',
                        data: data.peakHours.map((h) => h.sessions),
                        colors: data.peakHours.map((h) => HOUR_DAYPART_COLOR(h.hour)),
                      },
                    ]}
                  />
                </ChartCard>

                <Card title="Daypart & Weekend Summary" subtitle="Morning, afternoon, evening, and weekend fashion traffic">
                  <div className="space-y-2.5">
                    {data.dayparts?.map((dp) => (
                      <div key={dp.label} className="p-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                        <span className="text-[12px] font-medium text-[#172033]">{dp.label}</span>
                        <span className="text-[15px] font-semibold text-[#2563EB] tabular-nums">{dp.sessions}</span>
                      </div>
                    ))}
                    <div className="pt-2 border-t border-[#F1F5F9] space-y-2">
                      {data.weekdayVsWeekend.map((w) => (
                        <div key={w.day_type} className="p-3 rounded-xl border border-[#E2E8F0] bg-white flex items-center justify-between">
                          <div>
                            <span className="text-[13px] font-semibold text-[#172033] block">{w.day_type}</span>
                            <span className="text-[11px] text-[#64748B]">{w.avg_duration_sec}s avg duration</span>
                          </div>
                          <span className="text-[18px] font-semibold text-[#1D4ED8] tabular-nums">{w.sessions}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              </div>

              <Card title="Time-of-Day Fashion Heatmap" subtitle="Day of week x Hour (UTC) — deeper royal blue indicates higher session density">
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr>
                        <th className="p-2 text-left text-[#64748B] font-medium">Day</th>
                        {Array.from({ length: 24 }, (_, h) => (
                          <th key={h} className="p-1 text-center text-[#94A3B8] font-mono font-normal">
                            {String(h).padStart(2, '0')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {DAYS.map((dayName, dow) => (
                        <tr key={dayName}>
                          <td className="p-2 font-medium text-[#172033]">{dayName}</td>
                          {Array.from({ length: 24 }, (_, hr) => {
                            const val = matrixMap.get(`${dow}-${hr}`) || 0;
                            const alpha = val === 0 ? 0.04 : 0.14 + (val / maxCell) * 0.86;
                            return (
                              <td
                                key={hr}
                                title={`${dayName} ${String(hr).padStart(2, '0')}:00 UTC — ${val} dress sessions`}
                                className="p-1.5 text-center font-mono border border-white rounded"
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
            </>
          )}

          {['daily', 'weekly', 'monthly'].includes(mode) && (
            <ChartCard
              title={`${granularity.charAt(0).toUpperCase() + granularity.slice(1)} Fashion Engagement Trends`}
              subtitle="Switch between daily, weekly, and monthly product interaction aggregations"
              exportLabels={activeTrend.map((d) => d.period)}
              exportDatasets={[{ label: 'Sessions', data: activeTrend.map((d) => d.sessions) }]}
              action={
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]">
                  {['daily', 'weekly', 'monthly'].map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGranularity(g)}
                      className={`px-2.5 py-1 rounded-md font-medium capitalize transition-colors ${granularity === g ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#64748B] hover:text-[#2563EB]'
                        }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              }
            >
              {granularity === 'daily' ? (
                <TrendLineChart
                  labels={activeTrend.map((d) => d.period)}
                  yLabel="Sessions"
                  height={310}
                  datasets={[{ label: 'Daily Sessions', data: activeTrend.map((d) => d.sessions), color: '#0D9488', fill: true }]}
                />
              ) : (
                <VerticalBarChart
                  labels={activeTrend.map((d) => d.period)}
                  yLabel="Sessions"
                  height={310}
                  datasets={[
                    {
                      label: `${granularity} Sessions`,
                      data: activeTrend.map((d) => d.sessions),
                      color: granularity === 'weekly' ? '#4F46E5' : '#EA580C',
                    },
                  ]}
                />
              )}
            </ChartCard>
          )}

          {(mode === 'comparative' || mode === 'conversion') && (
            <Card title="Boutique-to-Boutique Fashion Comparison" subtitle="Benchmark qualified product sessions, reads, and duration across stores">
              <DataTable
                rows={data.storeComparison}
                columns={[
                  { key: 'code', label: 'Code', render: (s) => <span className="font-mono text-[12px]">{s.code}</span> },
                  { key: 'name', label: 'Boutique Name', sortable: true, render: (s) => <span className="font-medium text-[#172033]">{s.name}</span> },
                  { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (s) => <span className="font-semibold text-[#2563EB]">{s.sessions}</span> },
                  { key: 'detections', label: 'Raw Reads', align: 'right', sortable: true },
                  { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (s) => `${s.avg_duration_sec}s` },
                  { key: 'active_products', label: 'Active Products', align: 'right', sortable: true, render: (s) => s.active_products ?? s.active_dresses },
                ]}
              />
            </Card>
          )}

          <Card title="Fashion Retail Insights" subtitle="Derived from verified database records across Men's & Women's Wear">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.insights.map((ins, idx) => (
                <div key={idx} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#BFDBFE] transition-colors flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-[14px] font-semibold text-[#172033]">{ins.title}</h4>
                    <p className="text-[13px] text-[#64748B] mt-1 leading-snug">{ins.summary}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[12px] font-semibold text-[#1D4ED8] shrink-0">
                    {ins.metric}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
