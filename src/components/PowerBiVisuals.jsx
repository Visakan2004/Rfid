import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ExternalLink, Layers } from 'lucide-react';
import { ChartCard, ScatterPlotChart, StackedBarChart, VerticalBarChart } from './Charts.jsx';
import { ANALYTICS_COLORS, DEPARTMENT_COLORS, MULTI_COLOR_PALETTE, getDurationBandColors } from '../config/chartColors.js';
import { EmptyState, StatusBadge } from './ui.jsx';
import { DEPARTMENT_LABELS, DEPARTMENT_SHORT_LABELS } from '../utils/catalogueTaxonomy.js';
import { useFilters } from '../context/FilterContext.jsx';

export function MatrixTableCard({ matrixRows = [], onSelectCategory }) {
  const navigate = useNavigate();
  const { crossFilter, toggleCrossFilter } = useFilters();
  const [search, setSearch] = useState('');

  const filtered = search.trim()
    ? matrixRows.filter(
        (r) =>
          String(r.categoryName).toLowerCase().includes(search.toLowerCase()) ||
          String(r.mainDepartment).toLowerCase().includes(search.toLowerCase()) ||
          String(r.demographic).toLowerCase().includes(search.toLowerCase())
      )
    : matrixRows;

  return (
    <ChartCard
      title="Department × Category Performance Matrix"
      subtitle="Click a row to cross-filter visuals (Ctrl+Click for multi-select) or drill through into Category details"
      exportLabels={filtered.map((r) => `${DEPARTMENT_SHORT_LABELS[r.mainDepartment] || r.mainDepartment} - ${r.categoryName}`)}
      exportDatasets={[
        { label: 'Sessions', data: filtered.map((r) => r.sessions) },
        { label: 'Unique EPCs', data: filtered.map((r) => r.uniqueEpcs) },
        { label: 'POS Units Sold', data: filtered.map((r) => r.posUnitsSold) },
      ]}
      action={
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter matrix..."
          className="h-7 px-2.5 text-[11.5px] rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] text-[#172B4D] focus:outline-none focus:border-[#2864DC]"
        />
      }
    >
      {filtered.length === 0 ? (
        <EmptyState compact title="No matrix rows" description="No department/category interactions match current filters." />
      ) : (
        <div className="overflow-x-auto max-h-80 border border-[#E5EAF1] rounded-xl">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="sticky top-0 bg-[#F6F8FC] border-b border-[#E5EAF1] text-[#718096]">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Department</th>
                <th className="py-2.5 px-3 font-semibold">Category</th>
                <th className="py-2.5 px-3 font-semibold text-right">Sessions</th>
                <th className="py-2.5 px-3 font-semibold text-right">Unique EPCs</th>
                <th className="py-2.5 px-3 font-semibold text-right">Avg Dwell</th>
                <th className="py-2.5 px-3 font-semibold text-right">Mirror</th>
                <th className="py-2.5 px-3 font-semibold text-right">POS Sold</th>
                <th className="py-2.5 px-3 font-semibold text-right">Drill</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F7]">
              {filtered.slice(0, 30).map((r) => {
                const isSelected =
                  crossFilter.dimension === 'categoryId' &&
                  crossFilter.values.includes(String(r.categoryId));
                const dimmed =
                  crossFilter.dimension === 'categoryId' &&
                  crossFilter.mode === 'highlight' &&
                  !isSelected;
                return (
                  <tr
                    key={`${r.demographic}-${r.categoryId}`}
                    onClick={(e) => {
                      toggleCrossFilter({
                        dimension: 'categoryId',
                        value: String(r.categoryId),
                        label: r.categoryName,
                        sourceChart: 'matrix',
                        multiSelect: e.ctrlKey || e.metaKey,
                      });
                      if (onSelectCategory) onSelectCategory(r);
                    }}
                    className={`min-h-[44px] cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#EAF1FF]' : 'hover:bg-[#EAF1FF]/55'
                    } ${dimmed ? 'opacity-45' : ''}`}
                  >
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-[#172B4D]">
                        {DEPARTMENT_LABELS[r.mainDepartment] || r.mainDepartment}
                      </span>
                      {r.mainDepartment === 'kids' && r.demographic !== 'kids' && (
                        <span className="ml-1.5 text-[10.5px] text-[#718096]">
                          ({DEPARTMENT_SHORT_LABELS[r.demographic] || r.demographic})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#172B4D]">{r.categoryName}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#2864DC] tabular-nums">{r.sessions.toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-[#172B4D]">{r.uniqueEpcs.toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-[#718096]">{r.avgDurationSec}s</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-[#718096]">{r.mirrorSessions}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#15966A] tabular-nums">{r.posUnitsSold}</td>
                    <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => navigate(`/bi/drill/category/${r.categoryId}`)}
                        className="p-1 rounded-md text-[#2864DC] hover:bg-[#EAF1FF] cursor-pointer"
                        title="Drill-through to Category report"
                        aria-label={`Drill-through to ${r.categoryName}`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </ChartCard>
  );
}

export function DurationHistogramCard({ histogram = [] }) {
  return (
    <ChartCard
      title="Interaction Duration Distribution"
      subtitle="Qualified garment sessions bucketed by handling / dwell duration (seconds)"
      exportLabels={histogram.map((b) => b.bucket)}
      exportDatasets={[{ label: 'Sessions', data: histogram.map((b) => b.count) }]}
    >
      <VerticalBarChart
        labels={histogram.map((b) => b.bucket)}
        yLabel="Sessions"
        height={240}
        datasets={[
          {
            label: 'Sessions',
            data: histogram.map((b) => b.count),
            colors: getDurationBandColors(histogram.map((b) => b.bucket)),
          },
        ]}
      />
    </ChartCard>
  );
}

export function EngagementSalesScatterCard({ scatterProducts = [] }) {
  const navigate = useNavigate();
  const points = scatterProducts.map((p, idx) => ({
    x: Number(p.sessions || 0),
    y: Number(p.posUnitsSold || 0),
    label: p.name,
    sku: p.sku,
    id: p.id,
    color: DEPARTMENT_COLORS[String(p.department || '').toLowerCase()] || MULTI_COLOR_PALETTE[idx % MULTI_COLOR_PALETTE.length],
  }));

  return (
    <ChartCard
      title="Engagement vs POS Sales Correlation"
      subtitle="RFID interaction sessions vs verified/recorded POS units sold per product (click any point to drill through)"
      exportLabels={scatterProducts.map((p) => p.sku)}
      exportDatasets={[
        { label: 'Sessions', data: scatterProducts.map((p) => p.sessions) },
        { label: 'POS Units Sold', data: scatterProducts.map((p) => p.posUnitsSold) },
      ]}
    >
      <ScatterPlotChart
        points={points}
        xLabel="RFID Interaction Sessions"
        yLabel="POS Units Sold"
        height={250}
        onPointClick={(pt) => {
          if (pt?.id) navigate(`/bi/drill/product/${pt.id}`);
        }}
      />
    </ChartCard>
  );
}

export function ZoneHeatmapCard({ zoneHeatmap = [] }) {
  const navigate = useNavigate();
  const { crossFilter, toggleCrossFilter } = useFilters();
  const hours = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
  const maxVal = Math.max(
    1,
    ...zoneHeatmap.flatMap((z) => hours.map((h) => Number(z.hours?.[h] || 0)))
  );

  function cellBg(val) {
    if (!val) return 'bg-[#F6F8FC] text-[#94A3B8]';
    const r = val / maxVal;
    if (r >= 0.72) return 'bg-[#2864DD] text-white font-semibold';
    if (r >= 0.45) return 'bg-[#5284E7] text-white';
    if (r >= 0.22) return 'bg-[#DCE8FF] text-[#172B4D]';
    return 'bg-[#EAF1FF] text-[#2864DC]';
  }

  return (
    <ChartCard
      title="Store Zone × Hour Activity Heatmap"
      subtitle="Hourly intensity matrix (click any zone name to cross-filter or inspect zone drill-through)"
      exportLabels={zoneHeatmap.map((z) => z.zoneName)}
      exportDatasets={[{ label: 'Total Sessions', data: zoneHeatmap.map((z) => z.totalSessions) }]}
    >
      {zoneHeatmap.length === 0 ? (
        <EmptyState compact title="No zone activity" description="No zone sessions recorded in this date window." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="text-[#718096] border-b border-[#E5EAF1]">
                <th className="py-2 pr-3 text-left font-semibold">Store Zone</th>
                {hours.map((h) => (
                  <th key={h} className="py-2 px-1 text-center font-mono font-medium">{String(h).padStart(2, '0')}</th>
                ))}
                <th className="py-2 pl-2 text-right font-semibold">Total</th>
                <th className="py-2 pl-2 text-right font-semibold">Drill</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F7]">
              {zoneHeatmap.map((z) => {
                const selected = crossFilter.dimension === 'zoneId' && crossFilter.values.includes(String(z.zoneId));
                return (
                  <tr key={z.zoneId} className={selected ? 'bg-[#EAF1FF]/70' : ''}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => toggleCrossFilter({
                          dimension: 'zoneId',
                          value: String(z.zoneId),
                          label: z.zoneName,
                          sourceChart: 'zone-heatmap',
                          multiSelect: e.ctrlKey || e.metaKey,
                        })}
                        className={`text-left font-medium hover:text-[#2864DC] cursor-pointer ${
                          selected ? 'text-[#2864DC] font-semibold' : 'text-[#172B4D]'
                        }`}
                      >
                        {z.zoneCode} · {z.zoneName}
                      </button>
                    </td>
                    {hours.map((h) => {
                      const v = Number(z.hours?.[h] || 0);
                      return (
                        <td key={h} className="p-0.5 text-center">
                          <div className={`h-7 min-w-[26px] rounded flex items-center justify-center tabular-nums ${cellBg(v)}`} title={`${z.zoneName} @ ${h}:00 — ${v} sessions`}>
                            {v > 0 ? v : '·'}
                          </div>
                        </td>
                      );
                    })}
                    <td className="py-1.5 pl-2 text-right font-semibold text-[#172B4D] tabular-nums">{z.totalSessions}</td>
                    <td className="py-1.5 pl-2 text-right">
                      <button
                        type="button"
                        onClick={() => navigate(`/bi/drill/zone/${z.zoneId}`)}
                        className="p-1 rounded text-[#2864DC] hover:bg-[#EAF1FF] cursor-pointer"
                        title={`Open ${z.zoneName} report`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </ChartCard>
  );
}

export function DecompositionTreeCard({ tree }) {
  const navigate = useNavigate();
  const [selectedDeptKey, setSelectedDeptKey] = useState(tree?.children?.[0]?.key || 'women');
  const [selectedCatKey, setSelectedCatKey] = useState(null);

  if (!tree?.children?.length) {
    return (
      <ChartCard title="Product Performance Decomposition Tree" subtitle="Hierarchical drill-down from Store -> Department -> Category -> Product">
        <EmptyState compact title="No decomposition paths" description="No session data available for the current filters." />
      </ChartCard>
    );
  }

  const activeDept = tree.children.find((d) => d.key === selectedDeptKey) || tree.children[0];
  const activeCats = activeDept?.children || [];
  const activeCat = activeCats.find((c) => c.key === selectedCatKey) || activeCats[0] || null;
  const activeProducts = activeCat?.children || [];
  const rootTotal = Math.max(1, tree.totalSessions || 1);

  return (
    <ChartCard
      title="Product Performance Decomposition Tree"
      subtitle="Interactive Power BI-style root-cause breakdown: Store → Department → Category → Product"
    >
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 items-start">
        {/* Level 0: Root */}
        <div className="p-3.5 rounded-xl border border-[#C7DAFC] bg-[#EAF1FF]">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#2864DC]">Root Selection</div>
          <div className="text-[14px] font-bold text-[#172B4D] mt-1">{tree.label}</div>
          <div className="text-[22px] font-bold text-[#2864DC] tabular-nums mt-2">{tree.totalSessions.toLocaleString()}</div>
          <div className="text-[11.5px] text-[#718096]">Qualified RFID sessions</div>
        </div>

        {/* Level 1: Departments */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#718096]">1. Department</div>
          {tree.children.map((d) => {
            const pct = Math.round((d.totalSessions / rootTotal) * 100);
            const active = activeDept?.key === d.key;
            return (
              <button
                key={d.key}
                type="button"
                onClick={() => {
                  setSelectedDeptKey(d.key);
                  setSelectedCatKey(null);
                }}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  active ? 'bg-[#EAF1FF] border-[#2864DC]' : 'bg-white border-[#E5EAF1] hover:border-[#C7DAFC]'
                }`}
              >
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-semibold text-[#172B4D]">{d.label}</span>
                  <span className="font-mono font-bold text-[#2864DC] tabular-nums">{d.totalSessions.toLocaleString()}</span>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-[#F6F8FC] overflow-hidden">
                  <div className="h-full bg-[#2864DC] rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
              </button>
            );
          })}
        </div>

        {/* Level 2: Categories */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#718096]">2. Category</div>
          {activeCats.map((c) => {
            const pct = Math.round((c.totalSessions / Math.max(1, activeDept?.totalSessions || 1)) * 100);
            const active = activeCat?.key === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setSelectedCatKey(c.key)}
                className={`w-full text-left p-2 rounded-lg border transition-colors cursor-pointer ${
                  active ? 'bg-[#EAF1FF] border-[#2864DC]' : 'bg-white border-[#E5EAF1] hover:border-[#C7DAFC]'
                }`}
              >
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#172B4D] truncate">{c.label}</span>
                  <span className="font-mono font-semibold text-[#2864DC] tabular-nums">{c.totalSessions}</span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-[#F6F8FC] overflow-hidden">
                  <div className="h-full bg-[#5284E8] rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
              </button>
            );
          })}
        </div>

        {/* Level 3: Products */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#718096]">3. Leading Products</div>
          {activeProducts.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => navigate(`/bi/drill/product/${p.productId}`)}
              className="w-full text-left p-2 rounded-lg border border-[#E5EAF1] bg-white hover:border-[#2864DC] hover:bg-[#EAF1FF]/45 transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[#172B4D] truncate">{p.label}</div>
                <div className="text-[10.5px] font-mono text-[#718096]">{p.sku}</div>
              </div>
              <span className="font-mono text-[12px] font-bold text-[#2864DC] shrink-0">{p.totalSessions}</span>
            </button>
          ))}
        </div>
      </div>
    </ChartCard>
  );
}
