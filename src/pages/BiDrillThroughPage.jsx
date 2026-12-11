import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Activity, Layers, Monitor, Radio, ShoppingBag } from 'lucide-react';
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
import { DurationHistogramCard, EngagementSalesScatterCard } from '../components/PowerBiVisuals.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';

export default function BiDrillThroughPage() {
  const { entityType, entityId } = useParams();
  const { effectiveFilters } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [drawerProductId, setDrawerProductId] = useState(null);

  const loadDrill = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(effectiveFilters);
      const res = await apiRequest(`/api/analytics/drill/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}${qs}`);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, effectiveFilters]);

  useEffect(() => {
    loadDrill();
  }, [loadDrill]);

  const summary = data?.workspace?.summary || {};
  const backPath =
    entityType === 'reader'
      ? '/rfid/zx-oh'
      : entityType === 'mirror'
        ? '/rfid/smart-mirror'
        : entityType === 'zone'
          ? '/ai-intelligence?tab=zones'
          : '/analytics/departments';

  return (
    <div className="space-y-4">
      <PageHeader
        title={data?.entity?.title || `Drill-Through: ${entityType} #${entityId}`}
        subtitle={data?.entity?.subtitle || 'Context-preserved StyleHub BI Drill-Through View'}
        badge={<StatusBadge status="info" label="Drill-Through Context Active" />}
      />

      <FilterBar collapsibleAdvanced />

      <BiToolbar
        reportType="product_performance"
        backToPath={backPath}
        backLabel="Back to Report"
      />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={loadDrill} />}

      {!loading && !error && data && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              title="Qualified Sessions"
              value={summary.totalSessions ?? 0}
              unit="sessions"
              icon={Layers}
              provenance="observed"
            />
            <KpiCard
              title="RFID Detections"
              value={summary.totalDetections ?? 0}
              subValue={`${summary.uniqueEpcs ?? 0} unique EPCs`}
              icon={Radio}
              provenance="simulated"
            />
            <KpiCard
              title="Smart Mirror Sessions"
              value={summary.mirrorSessions}
              subValue={summary.mirrorAvgDurationSec ? `${summary.mirrorAvgDurationSec}s avg dwell` : 'No mirror data in scope'}
              icon={Monitor}
              comparisonUnavailableText="Mirror data optional"
              hideComparison
            />
            <KpiCard
              title="POS Units Sold"
              value={summary.posUnitsSold}
              subValue={summary.posRevenueInr != null ? `₹${Number(summary.posRevenueInr).toLocaleString('en-IN')}` : 'No POS sales in scope'}
              icon={ShoppingBag}
              provenance={summary.posUnitsSold != null ? 'verified' : 'unavailable'}
              hideComparison
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <DurationHistogramCard histogram={data.workspace?.durationHistogram || []} />
            <EngagementSalesScatterCard scatterProducts={data.workspace?.scatterProducts || []} />
          </div>

          <Card
            title="Products in Drill-Through Context"
            subtitle="Click any product row to open full SKU & RFID EPC history"
          >
            <DataTable
              rows={data.products || []}
              onRowClick={(p) => setDrawerProductId(p.id)}
              columns={[
                { key: 'sku', label: 'SKU', sortable: true, render: (p) => <span className="font-mono text-[12px] text-[#718096]">{p.sku}</span> },
                { key: 'name', label: 'Product', sortable: true, render: (p) => <span className="font-semibold text-[#172B4D]">{p.name}</span> },
                { key: 'category_name', label: 'Category', sortable: true },
                { key: 'color', label: 'Colour', render: (p) => p.color || p.dress_color || '—' },
                { key: 'size', label: 'Size', render: (p) => p.size || p.dress_size || '—' },
                { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (p) => <span className="font-semibold text-[#2864DC] tabular-nums">{p.sessions}</span> },
                { key: 'avg_duration_sec', label: 'Avg Dwell', align: 'right', sortable: true, render: (p) => `${p.avg_duration_sec}s` },
              ]}
            />
          </Card>
        </div>
      )}

      <DressDetailDrawer productId={drawerProductId} onClose={() => setDrawerProductId(null)} />
    </div>
  );
}
