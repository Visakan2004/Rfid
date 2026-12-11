import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, Layers, Monitor, Radio, ShoppingBag, TrendingUp } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  BiToolbar,
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  KpiCard,
  PageHeader,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';
import {
  DecompositionTreeCard,
  DurationHistogramCard,
  EngagementSalesScatterCard,
  MatrixTableCard,
} from '../components/PowerBiVisuals.jsx';
import { StackedBarChart, ChartCard } from '../components/Charts.jsx';
import { DEPARTMENT_LABELS } from '../utils/catalogueTaxonomy.js';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';

export default function SalesAnalyticsPage() {
  const navigate = useNavigate();
  const { filters, effectiveFilters, setApplicableFilters, toggleCrossFilter } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [comparePeriods, setComparePeriods] = useState(true);
  const [drawerProductId, setDrawerProductId] = useState(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(effectiveFilters);
      const res = await apiRequest(`/api/analytics/bi-workspace${qs}`);
      setData(res);
      if (res?.applicableFilters) setApplicableFilters(res.applicableFilters);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [effectiveFilters, setApplicableFilters]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const s = data?.summary || {};
  const prev = s.prevPeriod || {};
  const calcDelta = (cur, prv) => (cur != null && prv > 0 ? Number((((cur - prv) / prv) * 100).toFixed(1)) : null);

  const products = data?.scatterProducts || [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales & POS Conversion Analytics"
        subtitle="Compare RFID garment engagement against verified/recorded POS transactions across departments, categories, and price tiers."
        badge={<StatusBadge status={s.posTransactionsCount ? 'verified' : 'warning'} label={s.posTransactionsCount ? 'POS Correlation Active' : 'POS Pending'} />}
      />

      <FilterBar collapsibleAdvanced />

      <BiToolbar
        reportType="product_performance"
        showReportNav
        comparisonEnabled={comparePeriods}
        onToggleComparison={() => setComparePeriods((v) => !v)}
      />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={loadWorkspace} />}

      {!loading && !error && data && (
        <div className="space-y-5">
          {/* KPI Strip strictly distinguishing POS sales from RFID activity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              title="POS Units Sold"
              value={s.posUnitsSold}
              previousValue={comparePeriods ? prev.posUnitsSold : null}
              changePct={comparePeriods ? calcDelta(s.posUnitsSold, prev.posUnitsSold) : null}
              subValue={s.posTransactionsCount ? `${s.posTransactionsCount} POS transactions` : 'No POS transactions in window'}
              icon={ShoppingBag}
              provenance={s.posUnitsSold != null ? 'verified' : 'unavailable'}
              hideComparison={!comparePeriods}
            />
            <KpiCard
              title="POS Revenue (INR)"
              value={s.posRevenueInr != null ? `₹${Math.round(s.posRevenueInr).toLocaleString('en-IN')}` : null}
              subValue="Calculated strictly from pos_transactions"
              icon={TrendingUp}
              provenance={s.posRevenueInr != null ? 'verified' : 'unavailable'}
              hideComparison
            />
            <KpiCard
              title="Qualified RFID Sessions"
              value={s.totalSessions ?? 0}
              previousValue={comparePeriods ? prev.totalSessions : null}
              changePct={comparePeriods ? calcDelta(s.totalSessions, prev.totalSessions) : null}
              subValue={`${s.uniqueEpcs ?? 0} unique EPCs · not purchases`}
              icon={Layers}
              provenance="observed"
              hideComparison={!comparePeriods}
            />
            <KpiCard
              title="Smart Mirror Sessions"
              value={s.mirrorSessions}
              subValue={s.mirrorAvgDurationSec ? `${s.mirrorAvgDurationSec}s avg stay` : 'No mirror sessions in window'}
              icon={Monitor}
              comparisonUnavailableText="Mirror data unavailable"
              hideComparison
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <EngagementSalesScatterCard scatterProducts={products} />
            <ChartCard
              title="Category Volume by Department (Stacked)"
              subtitle="Click any segment to cross-filter by Category"
              exportLabels={data.stackedDepartments?.labels || []}
              exportDatasets={data.stackedDepartments?.datasets || []}
            >
              <StackedBarChart
                labels={data.stackedDepartments?.labels || []}
                datasets={data.stackedDepartments?.datasets || []}
                yLabel="Qualified Sessions"
                height={250}
                onBarClick={(_, catLabel) => {
                  const row = (data.matrixRows || []).find((m) => m.categoryName === catLabel);
                  if (row) {
                    toggleCrossFilter({
                      dimension: 'categoryId',
                      value: String(row.categoryId),
                      label: row.categoryName,
                      sourceChart: 'stacked-category',
                    });
                  }
                }}
              />
            </ChartCard>
          </div>

          <MatrixTableCard matrixRows={data.matrixRows || []} />

          <DecompositionTreeCard tree={data.decompositionTree} />

          <Card
            title="Product Engagement vs POS Sales Detail"
            subtitle="Click any row for product drawer or drill-through"
          >
            <DataTable
              rows={products}
              onRowClick={(p) => setDrawerProductId(p.id)}
              columns={[
                { key: 'sku', label: 'SKU', sortable: true, render: (p) => <span className="font-mono text-[12px] text-[#718096]">{p.sku}</span> },
                { key: 'name', label: 'Product', sortable: true, render: (p) => <span className="font-semibold text-[#172B4D]">{p.name}</span> },
                { key: 'department', label: 'Department', sortable: true, render: (p) => DEPARTMENT_LABELS[p.department] || p.department },
                { key: 'categoryName', label: 'Category', sortable: true },
                { key: 'sessions', label: 'RFID Sessions', align: 'right', sortable: true, render: (p) => <span className="font-semibold text-[#2864DC] tabular-nums">{p.sessions}</span> },
                { key: 'triedSessions', label: 'Try-ons', align: 'right', sortable: true },
                { key: 'posUnitsSold', label: 'POS Units Sold', align: 'right', sortable: true, render: (p) => <span className="font-semibold text-[#15966A] tabular-nums">{p.posUnitsSold}</span> },
                {
                  key: 'posRevenueInr',
                  label: 'POS Revenue',
                  align: 'right',
                  sortable: true,
                  render: (p) => <span className="tabular-nums">₹{Math.round(p.posRevenueInr || 0).toLocaleString('en-IN')}</span>,
                },
                {
                  key: 'drill',
                  label: 'Drill',
                  render: (p) => (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/bi/drill/product/${p.id}`);
                      }}
                      className="text-[11.5px] font-semibold text-[#2864DC] hover:underline cursor-pointer"
                    >
                      Report ↗
                    </button>
                  ),
                },
              ]}
            />
          </Card>
        </div>
      )}

      <DressDetailDrawer productId={drawerProductId} onClose={() => setDrawerProductId(null)} />
    </div>
  );
}
