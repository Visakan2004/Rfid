import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ExternalLink, Shirt } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import DressGallery from '../components/DressGallery.jsx';
import { DEPARTMENT_LABELS, DEPARTMENT_SHORT_LABELS, getColourSwatch, getMainDepartment } from '../utils/catalogueTaxonomy.js';
import {
  BiToolbar,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';
import {
  ANALYTICS_COLORS,
  ChartCard,
  DonutChart,
  getCategoryBarColors,
  getDistinctSeriesColors,
  getEngagementColorArray,
  getSizeBarColors,
  HorizontalBarChart,
  VerticalBarChart,
} from '../components/Charts.jsx';
import { DurationHistogramCard, EngagementSalesScatterCard } from '../components/PowerBiVisuals.jsx';

export default function ProductIntelligencePage({ mode = 'performance' }) {
  const navigate = useNavigate();
  const { effectiveFilters, crossFilter, toggleCrossFilter } = useFilters();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [biData, setBiData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [compareIds, setCompareIds] = useState([]);
  const [selectedDressId, setSelectedDressId] = useState(() => {
    const idParam = searchParams.get('productId') || searchParams.get('dressId');
    return idParam ? Number(idParam) : null;
  });

  useEffect(() => {
    const idParam = searchParams.get('productId') || searchParams.get('dressId');
    if (idParam) setSelectedDressId(Number(idParam));
  }, [searchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery({
        ...effectiveFilters,
        compareIds: compareIds.length > 0 ? compareIds.join(',') : '',
      });
      const [res, biRes] = await Promise.all([
        apiRequest(`/api/analytics/products${qs}`),
        apiRequest(`/api/analytics/bi-workspace${buildQuery(effectiveFilters)}`).catch(() => null),
      ]);
      setData(res);
      setBiData(biRes);
      if (compareIds.length === 0 && res.products?.length >= 2) {
        setCompareIds([res.products[0].id, res.products[1].id]);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [effectiveFilters, compareIds.join(',')]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function openDressDetail(id) {
    setSelectedDressId(id);
  }

  function closeDressDetail() {
    setSelectedDressId(null);
    if (searchParams.has('productId') || searchParams.has('dressId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('productId');
      next.delete('dressId');
      setSearchParams(next, { replace: true });
    }
  }

  function toggleCompare(id) {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev
    );
  }

  const filteredProducts = (data?.products || []).filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.primary_epc || '').toLowerCase().includes(q) ||
      (p.category_name || '').toLowerCase().includes(q) ||
      (p.subcategory || p.dress_type || '').toLowerCase().includes(q) ||
      (p.color || p.dress_color || '').toLowerCase().includes(q) ||
      (p.size || p.dress_size || '').toLowerCase().includes(q)
    );
  });

  const meta = {
    performance: { title: 'Product Performance', subtitle: "Evaluate Men's Wear & Women's Wear interaction volume, dwell duration, and category trends." },
    sizes: { title: 'Fashion Size Analysis', subtitle: "Aggregated RFID interaction engagement across Men's & Women's stocked sizes." },
    colours: { title: 'Colour & Category Analysis', subtitle: 'Compare garment engagement across colourways, categories, and silhouettes.' },
    'most-interacted': { title: 'Most Interacted Products', subtitle: 'Top fashion SKUs attracting the highest interaction session counts.' },
    'least-interacted': { title: 'Least Interacted Products', subtitle: 'Lowest-engaged SKUs requiring merchandising or zone placement review.' },
    compare: { title: 'Product Comparison', subtitle: 'Compare engagement volume, duration, and share across 2–4 fashion SKUs.' },
    ranking: { title: 'Product Engagement Ranking', subtitle: 'Fastest-growing and declining fashion SKUs across the selected window.' },
  }[mode] || { title: 'Product Intelligence', subtitle: '' };

  const sizes = data?.breakdowns?.sizes || [];
  const colors = data?.breakdowns?.colors || [];
  const types = data?.breakdowns?.categories?.length ? data.breakdowns.categories : (data?.breakdowns?.types || []);

  return (
    <div className="space-y-6">
      <SectionTabs section="product_management" />
      <PageHeader title={meta.title} subtitle={meta.subtitle} />
      <FilterBar collapsibleAdvanced showReader={false} />
      <BiToolbar reportType="product_performance" showReportNav />

      {loading && <LoadingState message="Computing fashion product analytics..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {mode === 'sizes' && (
            sizes.length === 0 ? (
              <EmptyState title="No size attributes found" description="Add sizes to fashion product records to enable size engagement comparisons." />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <ChartCard
                  title="Engagement by Garment Size"
                  subtitle="Qualified interaction sessions grouped by product size"
                  exportLabels={sizes.map((s) => `Size ${s.label}`)}
                  exportDatasets={[{ label: 'Sessions', data: sizes.map((s) => s.sessions) }]}
                >
                  <VerticalBarChart
                    labels={sizes.map((s) => `Size ${s.label}`)}
                    yLabel="Sessions"
                    datasets={[
                      { label: 'Sessions', data: sizes.map((s) => s.sessions), colors: getSizeBarColors(sizes.map((s) => s.label)) },
                      { label: 'Avg Duration (s)', data: sizes.map((s) => s.avg_duration_sec), color: ANALYTICS_COLORS.warning },
                    ]}
                  />
                </ChartCard>

                <Card title="Size Engagement Breakdown" subtitle="Aggregated anonymous tag-session counts per size">
                  <DataTable
                    enableColumnToggle={false}
                    rows={sizes}
                    columns={[
                      { key: 'label', label: 'Size', render: (r) => <StatusBadge status="info" label={`Size ${r.label}`} /> },
                      { key: 'product_count', label: 'Active SKUs', align: 'right', render: (r) => r.product_count ?? r.dress_count },
                      { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (r) => <span className="font-semibold text-[#2563EB]">{r.sessions}</span> },
                      { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', render: (r) => `${r.avg_duration_sec}s` },
                      { key: 'sharePct', label: 'Share', align: 'right', render: (r) => `${r.sharePct}%` },
                    ]}
                  />
                </Card>
              </div>
            )
          )}

          {mode === 'colours' && (
            <div className="space-y-6">
              {colors.length === 0 ? (
                <EmptyState title="No colour attributes found" description="Add colour metadata to products to enable colour analysis." />
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <ChartCard
                    title="Product Engagement by Colour"
                    subtitle="Click a slice to cross-filter colourways"
                    exportLabels={colors.map((c) => c.label)}
                    exportDatasets={[{ label: 'Sessions', data: colors.map((c) => c.sessions) }]}
                  >
                    <DonutChart
                      labels={colors.slice(0, 10).map((c) => c.label)}
                      values={colors.slice(0, 10).map((c) => c.sessions)}
                      colors={getEngagementColorArray(colors.slice(0, 10).map((c) => c.label))}
                      onSliceClick={(idx) => {
                        const c = colors[idx];
                        if (c?.label) {
                          toggleCrossFilter({ dimension: 'color', value: c.label, label: c.label, sourceChart: 'product-colour-donut' });
                        }
                      }}
                    />
                  </ChartCard>

                  <ChartCard
                    title="Engagement by Category"
                    subtitle="Click a bar to cross-filter categories"
                    exportLabels={types.map((t) => t.label)}
                    exportDatasets={[{ label: 'Sessions', data: types.map((t) => t.sessions) }]}
                  >
                    <HorizontalBarChart
                      labels={types.slice(0, 12).map((t) => t.department ? `${DEPARTMENT_SHORT_LABELS[t.department] || t.department} · ${t.label}` : t.label)}
                      values={types.slice(0, 12).map((t) => t.sessions)}
                      label="Sessions"
                      colors={getCategoryBarColors(types.slice(0, 12).map((t) => t.label))}
                      multiColor
                      highlightedIndices={
                        crossFilter.dimension === 'categoryId' && crossFilter.mode === 'highlight'
                          ? new Set(types.slice(0, 12).map((t, i) => (crossFilter.values.includes(String(t.id || t.category_id || '')) ? i : -1)).filter((i) => i >= 0))
                          : null
                      }
                      onBarClick={(idx) => {
                        const t = types[idx];
                        const cid = t?.id || t?.category_id;
                        if (cid) {
                          toggleCrossFilter({ dimension: 'categoryId', value: String(cid), label: t.label, sourceChart: 'product-category-bar' });
                        }
                      }}
                    />
                  </ChartCard>
                </div>
              )}

              {colors.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card title="Colourway Performance Ledger" subtitle="Sessions, detections, and average duration by product colour">
                    <DataTable
                      enableColumnToggle={false}
                      rows={colors}
                      columns={[
                        {
                          key: 'label',
                          label: 'Colour',
                          sortable: true,
                          render: (r) => {
                            const sw = getColourSwatch(r.label);
                            return (
                              <span className="inline-flex items-center gap-2 font-medium text-[#172033]">
                                <span
                                  className="w-3 h-3 rounded-full border shrink-0"
                                  style={{ backgroundColor: sw.hex, borderColor: sw.border || 'rgba(15,23,42,0.2)' }}
                                />
                                <span>{r.label}</span>
                              </span>
                            );
                          },
                        },
                        { key: 'product_count', label: 'SKUs', align: 'right', render: (r) => r.product_count ?? r.dress_count },
                        { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (r) => <span className="font-semibold text-[#2563EB]">{r.sessions}</span> },
                        { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', render: (r) => `${r.avg_duration_sec}s` },
                        { key: 'sharePct', label: 'Share', align: 'right', render: (r) => `${r.sharePct}%` },
                      ]}
                    />
                  </Card>

                  <Card title="Size Engagement Breakdown" subtitle="Aggregated anonymous tag-session counts per stocked garment size">
                    <DataTable
                      enableColumnToggle={false}
                      rows={sizes}
                      columns={[
                        { key: 'label', label: 'Size', render: (r) => <StatusBadge status="info" label={`Size ${r.label}`} /> },
                        { key: 'product_count', label: 'SKUs', align: 'right', render: (r) => r.product_count ?? r.dress_count },
                        { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (r) => <span className="font-semibold text-[#2563EB]">{r.sessions}</span> },
                        { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', render: (r) => `${r.avg_duration_sec}s` },
                        { key: 'sharePct', label: 'Share', align: 'right', render: (r) => `${r.sharePct}%` },
                      ]}
                    />
                  </Card>
                </div>
              )}
            </div>
          )}

          {mode === 'most-interacted' && (
            <ChartCard
              title="Top Most Interacted Fashion Products"
              subtitle={data.rankingCriteria}
              exportLabels={data.rankings.mostInteracted.map((p) => p.name)}
              exportDatasets={[{ label: 'Sessions', data: data.rankings.mostInteracted.map((p) => p.sessions) }]}
            >
              <HorizontalBarChart
                labels={data.rankings.mostInteracted.map((p) => p.name)}
                values={data.rankings.mostInteracted.map((p) => p.sessions)}
                label="Sessions"
                multiColor
                colors={getDistinctSeriesColors(data.rankings.mostInteracted.map((p) => p.name))}
                height={340}
              />
            </ChartCard>
          )}

          {mode === 'least-interacted' && (
            <ChartCard
              title="Bottom Least Interacted Fashion Products"
              subtitle="Products with lowest qualified session volume in active scope"
              exportLabels={data.rankings.leastInteracted.map((p) => p.name)}
              exportDatasets={[{ label: 'Sessions', data: data.rankings.leastInteracted.map((p) => p.sessions) }]}
            >
              <HorizontalBarChart
                labels={data.rankings.leastInteracted.map((p) => p.name)}
                values={data.rankings.leastInteracted.map((p) => p.sessions)}
                label="Sessions"
                multiColor
                colors={getDistinctSeriesColors(data.rankings.leastInteracted.map((p) => p.name))}
                height={340}
              />
            </ChartCard>
          )}

          {mode === 'ranking' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card title="Highest Growth Products" subtitle="Strongest positive period-over-period growth">
                <DataTable
                  enableColumnToggle={false}
                  rows={data.rankings.highestGrowth}
                  columns={[
                    { key: 'name', label: 'Product', render: (r) => <span className="font-medium text-[#172033]">{r.name}</span> },
                    { key: 'department', label: 'Dept', render: (r) => <StatusBadge status={r.department === 'men' || r.department === 'boys' ? 'info' : 'success'} label={DEPARTMENT_SHORT_LABELS[r.department] || r.department} /> },
                    { key: 'sessions', label: 'Sessions', align: 'right', sortable: true },
                    { key: 'growthPct', label: 'Growth', align: 'right', render: (r) => <span className="font-semibold text-[#16A34A]">+{r.growthPct}%</span> },
                  ]}
                />
              </Card>
              <Card title="Declining Engagement Products" subtitle="Products with negative period-over-period change">
                <DataTable
                  enableColumnToggle={false}
                  rows={data.rankings.declining}
                  columns={[
                    { key: 'name', label: 'Product', render: (r) => <span className="font-medium text-[#172033]">{r.name}</span> },
                    { key: 'department', label: 'Dept', render: (r) => <StatusBadge status={r.department === 'men' || r.department === 'boys' ? 'info' : 'success'} label={DEPARTMENT_SHORT_LABELS[r.department] || r.department} /> },
                    { key: 'sessions', label: 'Sessions', align: 'right', sortable: true },
                    { key: 'growthPct', label: 'Change', align: 'right', render: (r) => <span className="font-semibold text-[#DC2626]">{r.growthPct}%</span> },
                  ]}
                />
              </Card>
            </div>
          )}

          {mode === 'compare' && (
            <Card title="Multi-Product Engagement Comparison" subtitle="Select 2 to 4 products across Men's or Women's Wear to compare volume and duration">
              <div className="flex flex-wrap gap-2 mb-5">
                {data.products.map((p) => {
                  const selected = compareIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleCompare(p.id)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors ${selected
                        ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-sm'
                        : 'bg-[#F8FAFC] text-[#172033] border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE]'
                        }`}
                    >
                      {p.image_url && (
                        <img src={p.image_url} alt={p.name} className="w-5 h-5 rounded object-contain bg-white border border-white/60 shrink-0" />
                      )}
                      <span>{p.name}</span>
                    </button>
                  );
                })}
              </div>

              {data.comparison?.items?.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <VerticalBarChart
                    labels={data.comparison.items.map((p) => p.name)}
                    yLabel="Value"
                    datasets={[
                      { label: 'Sessions', data: data.comparison.items.map((p) => p.sessions), color: ANALYTICS_COLORS.primary },
                      { label: 'Avg Duration (s)', data: data.comparison.items.map((p) => p.avg_duration_sec), color: ANALYTICS_COLORS.warning },
                    ]}
                  />
                  <DataTable
                    enableColumnToggle={false}
                    rows={data.comparison.items}
                    columns={[
                      { key: 'name', label: 'Product' },
                      { key: 'category_name', label: 'Category', render: (r) => r.category_name || r.subcategory || '-' },
                      { key: 'sessions', label: 'Sessions', align: 'right' },
                      { key: 'avg_duration_sec', label: 'Avg Dur (s)', align: 'right' },
                      { key: 'engagementSharePct', label: 'Share', align: 'right', render: (r) => `${r.engagementSharePct}%` },
                    ]}
                  />
                </div>
              )}
            </Card>
          )}

          {mode === 'performance' && biData && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <DurationHistogramCard histogram={biData.durationHistogram || []} />
              <EngagementSalesScatterCard scatterProducts={biData.scatterProducts || []} />
            </div>
          )}

          {mode === 'performance' && (
            <DressGallery
              products={data.products || []}
              onSelectProduct={openDressDetail}
              initialLimit={8}
            />
          )}

          <Card title="Fashion Product Engagement Ledger" subtitle="Click any product row to inspect history, store zones, and RFID tags">
            <DataTable
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search product name, SKU, RFID EPC, category, size, or colour..."
              rows={filteredProducts}
              onRowClick={(p) => openDressDetail(p.id)}
              columns={[
                {
                  key: 'name',
                  label: 'Product',
                  sortable: true,
                  render: (p) => (
                    <div className="flex items-center gap-3">
                      {p.image_url ? (
                        <img src={p.image_url} alt={p.name} className="w-10 h-10 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0" />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                          <Shirt className="w-5 h-5" />
                        </div>
                      )}
                      <div>
                        <span className="font-medium text-[#172033] block">{p.name}</span>
                        <span className="text-[11px] font-mono text-[#64748B]">{p.sku}</span>
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'primary_epc',
                  label: 'RFID / EPC',
                  sortable: true,
                  render: (p) => (
                    <div>
                      <span className="font-mono text-[11px] text-[#172033] block">{p.primary_epc || 'Unmapped'}</span>
                      {p.tag_count > 1 && (
                        <span className="text-[10.5px] text-[#64748B]">+{p.tag_count - 1} tags</span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'department',
                  label: 'Collection',
                  sortable: true,
                  render: (p) => {
                    const main = getMainDepartment(p.department);
                    return (
                      <StatusBadge
                        status={main === 'men' ? 'info' : main === 'women' ? 'success' : 'warning'}
                        label={DEPARTMENT_LABELS[main] || main}
                      />
                    );
                  },
                },
                { key: 'category_name', label: 'Category', sortable: true, render: (p) => p.category_name || p.subcategory || '-' },
                { key: 'sessions', label: 'Pick-up Sessions', align: 'right', sortable: true, render: (p) => <span className="font-semibold text-[#2563EB] tabular-nums">{p.sessions}</span> },
                { key: 'tried_sessions', label: 'Try-on Sessions', align: 'right', sortable: true, render: (p) => <span className="tabular-nums text-[#172033]">{p.tried_sessions ?? 0}</span> },
                { key: 'sold_count', label: 'Purchases', align: 'right', sortable: true, render: (p) => <span className="font-semibold text-[#15803D] tabular-nums">{p.sold_count ?? 0}</span> },
                { key: 'returned_count', label: 'Returns', align: 'right', sortable: true, render: (p) => <span className="tabular-nums text-[#B45309]">{p.returned_count ?? 0}</span> },
                { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (p) => `${p.avg_duration_sec}s` },
                {
                  key: 'conversion_rate',
                  label: 'Conv. Rate',
                  align: 'right',
                  sortable: true,
                  render: (p) =>
                    p.conversion_rate !== null && p.conversion_rate !== undefined ? (
                      <span className="font-semibold text-[#172033] tabular-nums">{p.conversion_rate}%</span>
                    ) : (
                      <span className="text-[#94A3B8]">N/A</span>
                    ),
                },
                {
                  key: 'performance_status',
                  label: 'Status',
                  sortable: true,
                  render: (p) => {
                    const st = p.performance_status || 'Steady';
                    const badgeType =
                      st === 'Top Performer' ? 'online'
                        : st === 'High Try-Low Conv' ? 'warning'
                          : st === 'Underperforming' || st === 'Inactive' ? 'offline'
                            : 'info';
                    return <StatusBadge status={badgeType} label={st} />;
                  },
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
                      className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#2864DC] hover:underline cursor-pointer"
                    >
                      Report <ExternalLink className="w-3 h-3" />
                    </button>
                  ),
                },
              ]}
            />
          </Card>
        </div>
      )}

      <DressDetailDrawer productId={selectedDressId} onClose={closeDressDetail} />
    </div>
  );
}
