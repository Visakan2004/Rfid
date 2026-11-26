import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, Layers, Repeat, Shirt, Users } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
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
  DonutChart,
  HorizontalBarChart,
  TrendLineChart,
  VerticalBarChart,
} from '../components/Charts.jsx';

export default function DepartmentAnalyticsPage() {
  const navigate = useNavigate();
  const { filters, updateFilter } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery({ ...filters, department: '' });
      const res = await apiRequest(`/api/analytics/executive${qs}`);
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

  const dc = data?.departmentComparison;
  const men = dc?.men || { totalSessions: 0, totalDetections: 0, uniqueProducts: 0, totalCatalogProducts: 0, avgDurationSec: 0, repeatInteractionRate: 0, growthPct: null };
  const women = dc?.women || { totalSessions: 0, totalDetections: 0, uniqueProducts: 0, totalCatalogProducts: 0, avgDurationSec: 0, repeatInteractionRate: 0, growthPct: null };
  const totalDeptSessions = Math.max(1, men.totalSessions + women.totalSessions);
  const menSharePct = Number(((men.totalSessions / totalDeptSessions) * 100).toFixed(1));
  const womenSharePct = Number((100 - menSharePct).toFixed(1));

  const dailySeries = dc?.dailySeries || [];
  const categoryRows = dc?.categoryComparison || [];
  const zoneRows = dc?.zoneComparison || [];

  const categoryCols = [
    {
      key: 'department',
      label: 'Department',
      render: (r) => (
        <StatusBadge
          status={r.department === 'men' ? 'info' : 'success'}
          label={r.department === 'men' ? "Men's Wear" : "Women's Wear"}
        />
      ),
    },
    { key: 'category_name', label: 'Category', render: (r) => <span className="font-semibold text-[#172033]">{r.category_name}</span> },
    { key: 'sessions', label: 'Sessions', align: 'right', render: (r) => <span className="font-semibold text-[#2563EB] tabular-nums">{r.sessions}</span> },
    { key: 'detections', label: 'RFID Reads', align: 'right', render: (r) => <span className="tabular-nums">{r.detections}</span> },
    { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', render: (r) => <span className="tabular-nums">{r.avg_duration_sec}s</span> },
  ];

  return (
    <div className="space-y-6">
      <SectionTabs section="customer_analysis" />
      <PageHeader
        title="Men's vs Women's Fashion Analytics"
        subtitle="Compare customer garment engagement, category velocity, dwell times, and boutique zone traffic across both departments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                updateFilter({ department: 'men' });
                navigate('/products/performance');
              }}
            >
              Drill into Men&apos;s Wear <ArrowRight className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                updateFilter({ department: 'women' });
                navigate('/products/performance');
              }}
            >
              Drill into Women&apos;s Wear <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        }
      />

      <FilterBar />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* Department Summary Banner Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card
              title="Men's Wear Intelligence"
              subtitle={`${men.uniqueProducts} of ${men.totalCatalogProducts} active menswear SKUs interacted`}
              action={<StatusBadge status="info" label={`${menSharePct}% of total sessions`} />}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <KpiCard title="Sessions" value={men.totalSessions} changePct={men.growthPct} unit="sessions" icon={Layers} />
                <KpiCard title="RFID Reads" value={men.totalDetections} unit="reads" icon={Users} />
                <KpiCard title="Avg Dwell" value={men.avgDurationSec} unit="sec" icon={Clock} />
                <KpiCard title="Repeat Rate" value={men.repeatInteractionRate} unit="%" icon={Repeat} />
              </div>
            </Card>

            <Card
              title="Women's Wear Intelligence"
              subtitle={`${women.uniqueProducts} of ${women.totalCatalogProducts} active womenswear SKUs interacted`}
              action={<StatusBadge status="success" label={`${womenSharePct}% of total sessions`} />}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <KpiCard title="Sessions" value={women.totalSessions} changePct={women.growthPct} unit="sessions" icon={Layers} />
                <KpiCard title="RFID Reads" value={women.totalDetections} unit="reads" icon={Shirt} />
                <KpiCard title="Avg Dwell" value={women.avgDurationSec} unit="sec" icon={Clock} />
                <KpiCard title="Repeat Rate" value={women.repeatInteractionRate} unit="%" icon={Repeat} />
              </div>
            </Card>
          </div>

          {/* Trend & Split Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <ChartCard
              className="xl:col-span-8"
              title="Daily Department Interaction Trend"
              subtitle="Qualified daily sessions side-by-side for Women's Wear and Men's Wear"
              exportLabels={dailySeries.map((d) => d.bucket)}
              exportDatasets={[
                { label: "Women's Wear", data: dailySeries.map((d) => d.women) },
                { label: "Men's Wear", data: dailySeries.map((d) => d.men) },
              ]}
            >
              <TrendLineChart
                labels={dailySeries.map((d) => d.bucket)}
                yLabel="Qualified Sessions"
                height={285}
                datasets={[
                  { label: "Women's Wear", data: dailySeries.map((d) => d.women), color: '#2563EB', fill: false },
                  { label: "Men's Wear", data: dailySeries.map((d) => d.men), color: '#0D9488', fill: false },
                ]}
              />
            </ChartCard>

            <ChartCard
              className="xl:col-span-4"
              title="Department Share Split"
              subtitle="Share of qualified garment interactions across departments"
              exportLabels={["Women's Wear", "Men's Wear"]}
              exportDatasets={[{ label: 'Sessions', data: [women.totalSessions, men.totalSessions] }]}
            >
              <DonutChart
                labels={["Women's Wear", "Men's Wear"]}
                values={[women.totalSessions, men.totalSessions]}
                colors={['#2563EB', '#0D9488']}
                height={240}
              />
              <div className="mt-4 pt-3 border-t border-[#F1F5F9] grid grid-cols-2 gap-2 text-[12px]">
                <div className="p-2.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE]">
                  <span className="text-[#1D4ED8] font-semibold block">Women&apos;s Wear</span>
                  <span className="text-[#172033] font-bold tabular-nums">{women.totalSessions} ({womenSharePct}%)</span>
                </div>
                <div className="p-2.5 rounded-lg bg-teal-50 border border-teal-200">
                  <span className="text-teal-700 font-semibold block">Men&apos;s Wear</span>
                  <span className="text-[#172033] font-bold tabular-nums">{men.totalSessions} ({menSharePct}%)</span>
                </div>
              </div>
            </ChartCard>
          </div>

          {/* Category Performance & Zone Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartCard
              title="Category Engagement Benchmark"
              subtitle="Top engaged product categories across Men's and Women's collections"
              exportLabels={categoryRows.slice(0, 10).map((c) => `${c.department === 'men' ? "Men's" : "Women's"} ${c.category_name}`)}
              exportDatasets={[{ label: 'Sessions', data: categoryRows.slice(0, 10).map((c) => c.sessions) }]}
            >
              <HorizontalBarChart
                labels={categoryRows.slice(0, 10).map((c) => `${c.department === 'men' ? "Men's" : "Women's"} ${c.category_name}`)}
                values={categoryRows.slice(0, 10).map((c) => c.sessions)}
                label="Sessions"
                multiColor
                colors={CHART_PALETTE}
                height={Math.max(260, Math.min(10, categoryRows.length) * 34)}
              />
            </ChartCard>

            <ChartCard
              title="Boutique Zone Activity by Department"
              subtitle="Comparison of Men's vs Women's sessions captured across store zones"
              exportLabels={zoneRows.map((z) => z.zone_name)}
              exportDatasets={[
                { label: "Women's Wear", data: zoneRows.map((z) => z.women_sessions) },
                { label: "Men's Wear", data: zoneRows.map((z) => z.men_sessions) },
              ]}
            >
              <VerticalBarChart
                labels={zoneRows.map((z) => z.zone_name)}
                yLabel="Sessions"
                height={300}
                datasets={[
                  { label: "Women's Wear", data: zoneRows.map((z) => z.women_sessions), color: '#2563EB' },
                  { label: "Men's Wear", data: zoneRows.map((z) => z.men_sessions), color: '#0D9488' },
                ]}
              />
            </ChartCard>
          </div>

          <Card title="All Category Performance Breakdown" subtitle="Sorted by total qualified RFID interaction sessions">
            <DataTable
              columns={categoryCols}
              rows={categoryRows}
              emptyTitle="No category interaction data"
              emptyDesc="Generate simulated events or ingest live RFID reads across products."
            />
          </Card>
        </div>
      )}
    </div>
  );
}
