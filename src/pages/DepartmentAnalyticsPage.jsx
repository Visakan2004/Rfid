import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, Layers, Repeat, Shirt, Users } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  BiToolbar,
  Button,
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  SectionTabs,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import {
  CHART_PALETTE,
  ChartCard,
  DEPARTMENT_COLORS,
  DonutChart,
  getCategoryBarColors,
  HorizontalBarChart,
  StackedBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';
import {
  DecompositionTreeCard,
  MatrixTableCard,
  ZoneHeatmapCard,
} from '../components/PowerBiVisuals.jsx';

const DEPT_BADGE_MAP = {
  men: { status: 'info', label: "Men's Wear", prefix: "Men's" },
  women: { status: 'success', label: "Women's Wear", prefix: "Women's" },
  kids: { status: 'warning', label: "Kids' Wear", prefix: "Kids'" },
  boys: { status: 'info', label: "Kids' (Boys)", prefix: "Boys'" },
  girls: { status: 'warning', label: "Kids' (Girls)", prefix: "Girls'" },
  baby: { status: 'neutral', label: "Kids' (Baby)", prefix: 'Baby' },
};

export default function DepartmentAnalyticsPage() {
  const navigate = useNavigate();
  const { filters, effectiveFilters, setApplicableFilters, toggleCrossFilter, updateFilter } = useFilters();
  const [data, setData] = useState(null);
  const [biData, setBiData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [comparePeriods, setComparePeriods] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery({ ...effectiveFilters, department: '' });
      const biQs = buildQuery(effectiveFilters);
      const [res, biRes] = await Promise.all([
        apiRequest(`/api/analytics/executive${qs}`),
        apiRequest(`/api/analytics/bi-workspace${biQs}`),
      ]);
      setData(res);
      setBiData(biRes);
      if (biRes?.applicableFilters) setApplicableFilters(biRes.applicableFilters);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [effectiveFilters, setApplicableFilters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const dc = data?.departmentComparison;
  const DEPT_LIST = [
    { key: 'women', label: "Women's Wear", badge: 'success', color: DEPARTMENT_COLORS.women, pillClass: 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]' },
    { key: 'men', label: "Men's Wear", badge: 'info', color: DEPARTMENT_COLORS.men, pillClass: 'bg-slate-50 border-slate-200 text-slate-700' },
    { key: 'kids', label: "Kids' Wear", badge: 'warning', color: DEPARTMENT_COLORS.kids, pillClass: 'bg-amber-50 border-amber-200 text-amber-700' },
  ];
  const KIDS_SUB_LIST = [
    { key: 'boys', label: 'Boys', color: DEPARTMENT_COLORS.boys, pillClass: 'bg-sky-50 border-sky-200 text-sky-700' },
    { key: 'girls', label: 'Girls', color: DEPARTMENT_COLORS.girls, pillClass: 'bg-blue-50 border-blue-200 text-blue-700' },
    { key: 'baby', label: 'Baby', color: DEPARTMENT_COLORS.baby, pillClass: 'bg-cyan-50 border-cyan-200 text-cyan-700' },
  ];
  const emptyMetrics = { totalSessions: 0, totalDetections: 0, uniqueProducts: 0, totalCatalogProducts: 0, avgDurationSec: 0, repeatInteractionRate: 0, growthPct: null };
  const deptSummaries = DEPT_LIST.map((d) => ({ ...d, ...(dc?.[d.key] || emptyMetrics) }));
  const kidsSubSummaries = KIDS_SUB_LIST.map((d) => ({ ...d, ...(dc?.[d.key] || emptyMetrics) }));
  const totalDeptSessions = Math.max(1, deptSummaries.reduce((acc, d) => acc + (d.totalSessions || 0), 0));

  const dailySeries = dc?.dailySeries || [];
  const categoryRows = dc?.categoryComparison || [];
  const zoneRows = dc?.zoneComparison || [];

  const categoryCols = [
    {
      key: 'department',
      label: 'Department',
      render: (r) => {
        const meta = DEPT_BADGE_MAP[r.department] || { status: 'neutral', label: r.department };
        return <StatusBadge status={meta.status} label={meta.label} />;
      },
    },
    { key: 'category_name', label: 'Category', render: (r) => <span className="font-semibold text-[#172033]">{r.category_name}</span> },
    { key: 'sessions', label: 'Sessions', align: 'right', render: (r) => <span className="font-semibold text-[#2563EB] tabular-nums">{r.sessions}</span> },
    { key: 'detections', label: 'RFID Reads', align: 'right', render: (r) => <span className="tabular-nums">{r.detections}</span> },
    { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', render: (r) => <span className="tabular-nums">{r.avg_duration_sec}s</span> },
  ];

  return (
    <div className="space-y-6">
      <SectionTabs section="product_interactions" />
      <PageHeader
        title="Department Analytics Across StyleHub"
        subtitle="Compare garment engagement, category velocity, dwell times, and zone activity across Men's, Women's & Kids' Wear."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {DEPT_LIST.map((d) => (
              <Button
                key={d.key}
                variant={d.key === 'women' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  updateFilter({ department: d.key });
                  navigate('/products/performance');
                }}
              >
                {d.label} <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            ))}
          </div>
        }
      />

      <FilterBar collapsibleAdvanced />

      <BiToolbar
        reportType="executive_summary"
        showReportNav
        comparisonEnabled={comparePeriods}
        onToggleComparison={() => setComparePeriods((v) => !v)}
      />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* Department Summary Banner Cards across all 5 departments */}
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-5">
            {deptSummaries.map((d) => {
              const sharePct = Number((((d.totalSessions || 0) / totalDeptSessions) * 100).toFixed(1));
              return (
                <Card
                  key={d.key}
                  title={d.label}
                  subtitle={`${d.uniqueProducts} of ${d.totalCatalogProducts} active SKUs interacted`}
                  action={
                    <div className="flex items-center gap-2">
                      <StatusBadge status={d.badge} label={`${sharePct}% share`} />
                      <button
                        type="button"
                        onClick={() => navigate(`/bi/drill/department/${d.key}`)}
                        className="text-[11.5px] font-semibold text-[#2864DC] hover:underline cursor-pointer"
                      >
                        Drill ↗
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 gap-3">
                    <KpiCard title="Sessions" value={d.totalSessions} changePct={comparePeriods ? d.growthPct : null} hideComparison={!comparePeriods} unit="sessions" icon={Layers} />
                    <KpiCard title="RFID Reads" value={d.totalDetections} hideComparison unit="reads" icon={Users} />
                    <KpiCard title="Avg Dwell" value={d.avgDurationSec} hideComparison unit="sec" icon={Clock} />
                    <KpiCard title="Repeat Rate" value={d.repeatInteractionRate} hideComparison unit="%" icon={Repeat} />
                  </div>
                </Card>
              );
            })}
          </div>

          {/* Trend & Split Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <ChartCard
              className="xl:col-span-8"
              title="Daily Department Interaction Trend"
              subtitle="Qualified daily sessions across Women's, Men's, and Kids' Wear"
              exportLabels={dailySeries.map((d) => d.bucket)}
              exportDatasets={DEPT_LIST.map((d) => ({
                label: d.label,
                data: dailySeries.map((row) => row[d.key] || 0),
              }))}
            >
              <TrendLineChart
                labels={dailySeries.map((d) => d.bucket)}
                yLabel="Qualified Sessions"
                height={285}
                datasets={DEPT_LIST.map((d) => ({
                  label: d.label,
                  data: dailySeries.map((row) => row[d.key] || 0),
                  color: d.color,
                  fill: false,
                }))}
              />
            </ChartCard>

            <ChartCard
              className="xl:col-span-4"
              title="Department Share Split"
              subtitle="Share of qualified garment interactions across the 3 main departments"
              exportLabels={deptSummaries.map((d) => d.label)}
              exportDatasets={[{ label: 'Sessions', data: deptSummaries.map((d) => d.totalSessions || 0) }]}
            >
              <DonutChart
                labels={deptSummaries.map((d) => d.label)}
                values={deptSummaries.map((d) => d.totalSessions || 0)}
                colors={deptSummaries.map((d) => d.color)}
                height={240}
                onSliceClick={(idx) => {
                  const chosen = deptSummaries[idx];
                  if (chosen) {
                    toggleCrossFilter({
                      dimension: 'department',
                      value: chosen.key,
                      label: chosen.label,
                      sourceChart: 'dept-donut',
                    });
                  }
                }}
              />
              <div className="mt-4 pt-3 border-t border-[#F1F5F9] grid grid-cols-2 gap-2 text-[12px]">
                {deptSummaries.map((d) => {
                  const pct = Number((((d.totalSessions || 0) / totalDeptSessions) * 100).toFixed(1));
                  return (
                    <div key={d.key} className={`p-2 rounded-lg border ${d.pillClass}`}>
                      <span className="font-semibold block">{d.label}</span>
                      <span className="text-[#172033] font-bold tabular-nums">{d.totalSessions} ({pct}%)</span>
                    </div>
                  );
                })}
              </div>
            </ChartCard>
          </div>

          {/* Category Performance & Zone Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartCard
              title="Category Engagement Benchmark"
              subtitle="Top engaged product categories across StyleHub"
              exportLabels={categoryRows.slice(0, 10).map((c) => `${DEPT_BADGE_MAP[c.department]?.prefix || c.department} ${c.category_name}`)}
              exportDatasets={[{ label: 'Sessions', data: categoryRows.slice(0, 10).map((c) => c.sessions) }]}
            >
              <HorizontalBarChart
                labels={categoryRows.slice(0, 10).map((c) => `${DEPT_BADGE_MAP[c.department]?.prefix || c.department} ${c.category_name}`)}
                values={categoryRows.slice(0, 10).map((c) => c.sessions)}
                label="Sessions"
                multiColor
                colors={getCategoryBarColors(categoryRows.slice(0, 10).map((c) => c.category_name))}
                height={Math.max(260, Math.min(10, categoryRows.length) * 34)}
                onBarClick={(idx) => {
                  const row = categoryRows[idx];
                  if (row?.category_id) {
                    toggleCrossFilter({
                      dimension: 'categoryId',
                      value: String(row.category_id),
                      label: row.category_name,
                      sourceChart: 'dept-category-bar',
                    });
                  }
                }}
              />
            </ChartCard>

            <ChartCard
              title="Store Zone Activity by Department"
              subtitle="Comparison of sessions captured across store zones by department"
              exportLabels={zoneRows.map((z) => z.zone_name)}
              exportDatasets={DEPT_LIST.map((d) => ({
                label: d.label,
                data: zoneRows.map((z) => z[`${d.key}_sessions`] || 0),
              }))}
            >
              <VerticalBarChart
                labels={zoneRows.map((z) => z.zone_name)}
                yLabel="Sessions"
                height={300}
                datasets={DEPT_LIST.map((d) => ({
                  label: d.label,
                  data: zoneRows.map((z) => z[`${d.key}_sessions`] || 0),
                  color: d.color,
                }))}
              />
            </ChartCard>
          </div>

          {/* Interactive Power BI Composition Matrix, Heatmap & Decomposition */}
          {biData && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartCard
                  title="Category Composition by Department (Stacked)"
                  subtitle="Click any bar segment to cross-filter visuals by Category"
                  exportLabels={biData.stackedDepartments?.labels || []}
                  exportDatasets={biData.stackedDepartments?.datasets || []}
                >
                  <StackedBarChart
                    labels={biData.stackedDepartments?.labels || []}
                    datasets={biData.stackedDepartments?.datasets || []}
                    yLabel="Qualified Sessions"
                    height={280}
                    onBarClick={(_, catLabel) => {
                      const row = (biData.matrixRows || []).find((m) => m.categoryName === catLabel);
                      if (row) {
                        toggleCrossFilter({
                          dimension: 'categoryId',
                          value: String(row.categoryId),
                          label: row.categoryName,
                          sourceChart: 'dept-stacked',
                        });
                      }
                    }}
                  />
                </ChartCard>
                <ZoneHeatmapCard zoneHeatmap={biData.zoneHeatmap || []} />
              </div>

              <MatrixTableCard matrixRows={biData.matrixRows || []} />

              <DecompositionTreeCard tree={biData.decompositionTree} />
            </div>
          )}

          <Card title="All Category Performance Breakdown" subtitle="Sorted by total qualified RFID interaction sessions">
            <DataTable
              columns={categoryCols}
              rows={categoryRows}
              emptyTitle="No category interaction data"
              emptyDesc="Generate simulated events or ingest live RFID reads across products."
            />
          </Card>

          <Card
            title="Kids' Wear Demographic Analytics (Internal Breakdown)"
            subtitle="Preserved Boys, Girls & Baby performance within the consolidated Kids' Wear department"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {kidsSubSummaries.map((sub) => (
                <div key={sub.key} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-bold text-[#0F172A]">{sub.label}</span>
                    <button
                      type="button"
                      onClick={() => {
                        updateFilter({ department: 'kids', demographic: sub.key });
                        navigate('/products/performance');
                      }}
                      className="text-[11.5px] font-medium text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Inspect ↗
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[12px]">
                    <div><span className="text-[#64748B] block">Sessions</span><strong className="text-[#0F172A]">{sub.totalSessions}</strong></div>
                    <div><span className="text-[#64748B] block">RFID Reads</span><strong className="text-[#0F172A]">{sub.totalDetections}</strong></div>
                    <div><span className="text-[#64748B] block">Avg Dwell</span><strong className="text-[#0F172A]">{sub.avgDurationSec}s</strong></div>
                    <div><span className="text-[#64748B] block">Repeat Rate</span><strong className="text-[#0F172A]">{sub.repeatInteractionRate}%</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
