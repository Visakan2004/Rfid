import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line, Scatter } from 'react-chartjs-2';
import { Download, ExternalLink, Maximize2, MoreHorizontal } from 'lucide-react';
import { EmptyState, Modal } from './ui/Primitives.jsx';
import {
  ANALYTICS_COLORS,
  CATEGORY_BAR_PALETTE,
  DEPARTMENT_COLORS,
  DONUT_COLOR_MAP,
  DONUT_ENGAGEMENT_PALETTE,
  MULTI_COLOR_PALETTE,
  getCategoryBarColors,
  getCategoryColorHex,
  getDistinctSeriesColors,
  getDurationBandColors,
  getEngagementColorArray,
  getEngagementColorHex,
  getHourDaypartColor,
  getSizeBarColors,
  getZoneBarColors,
} from '../config/chartColors.js';

export {
  ANALYTICS_COLORS,
  CATEGORY_BAR_PALETTE,
  DEPARTMENT_COLORS,
  DONUT_COLOR_MAP,
  DONUT_ENGAGEMENT_PALETTE,
  MULTI_COLOR_PALETTE,
  getCategoryBarColors,
  getCategoryColorHex,
  getDistinctSeriesColors,
  getDurationBandColors,
  getEngagementColorArray,
  getEngagementColorHex,
  getSizeBarColors,
  getZoneBarColors,
};

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

// Centralized StyleHub Multi-Colour Analytics Palette (zero intra-chart duplicates)
export const CHART_PALETTE = MULTI_COLOR_PALETTE;

export const HOUR_DAYPART_COLOR = getHourDaypartColor;

function hexToRgba(hex, alpha = 0.1) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return `rgba(40, 100, 221, ${alpha})`;
  const clean = hex.slice(1);
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(37, 99, 235, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const BASE_FONT = {
  family: "'Inter', sans-serif",
  size: 11,
};

function exportChartCsv(title, labels = [], datasets = []) {
  const headers = ['Label', ...datasets.map((d) => d.label || 'Value')];
  const rows = labels.map((lbl, idx) => [
    lbl,
    ...datasets.map((d) => (d.data?.[idx] !== undefined ? d.data[idx] : '')),
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ChartCard({
  title,
  subtitle,
  action = null,
  onViewDetails = null,
  exportLabels = [],
  exportDatasets = [],
  children,
  expandedChildren = null,
  className = '',
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    function onOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  return (
    <>
      <section className={`bg-white rounded-xl border border-[#E5EAF1] shadow-[0_1px_2px_rgba(23,43,77,0.04)] hover:border-[#D0D9E6] transition-colors flex flex-col min-w-0 ${className}`}>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#EEF2F7] flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-[#0F172A] leading-snug">{title}</h3>
            {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 max-w-full flex-wrap">
            {action}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="w-7 h-7 rounded-lg text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] flex items-center justify-center transition-colors"
                aria-label={`Chart options for ${title}`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <AnimatePresence>
                {menuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.16 }}
                    className="absolute right-0 mt-1 w-44 bg-white border border-[#E2E8F0] rounded-xl shadow-lg py-1 z-30 text-[12px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setExpanded(true);
                      }}
                      className="w-full px-3 py-2 text-left text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center gap-2 transition-colors"
                    >
                      <Maximize2 className="w-3.5 h-3.5" /> Expand visualization
                    </button>
                    {exportLabels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          exportChartCsv(title, exportLabels, exportDatasets);
                        }}
                        className="w-full px-3 py-2 text-left text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center gap-2 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" /> Export chart CSV
                      </button>
                    )}
                    {onViewDetails && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onViewDetails();
                        }}
                        className="w-full px-3 py-2 text-left text-[#2563EB] hover:bg-[#EFF6FF] flex items-center gap-2 font-medium transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> View details
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
        <div className="p-3.5 sm:p-5 flex-1 min-w-0">{children}</div>
      </section>

      <Modal open={expanded} onClose={() => setExpanded(false)} title={title} subtitle={subtitle} maxWidth="max-w-5xl">
        <div className="min-h-[420px]">{expandedChildren || children}</div>
      </Modal>
    </>
  );
}

export function TrendLineChart({ labels, datasets, yLabel = 'Sessions', height = 250, onPointClick = null, priorLabels = [] }) {
  if (!labels?.length || !datasets?.some((d) => d.data?.length > 0)) {
    return <EmptyState compact title="No trend activity" description="No qualified interaction sessions recorded in this date range." />;
  }

  return (
    <div style={{ height }} role="img" aria-label={`Line chart showing ${yLabel}`}>
      <Line
        data={{
          labels,
          datasets: datasets.map((d, idx) => {
            const stroke = d.color || CHART_PALETTE[idx % CHART_PALETTE.length];
            return {
              label: d.label,
              data: d.data,
              borderColor: stroke,
              backgroundColor: d.fill ? hexToRgba(stroke, 0.11) : 'transparent',
              borderDash: d.dashed ? [5, 5] : undefined,
              fill: Boolean(d.fill),
              tension: 0.32,
              pointRadius: 2.5,
              pointHoverRadius: 5,
              pointBackgroundColor: stroke,
              borderWidth: 2,
            };
          }),
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 350 },
          interaction: { mode: 'index', intersect: false },
          onClick: onPointClick
            ? (_, elements) => {
              if (elements?.length > 0) {
                const idx = elements[0].index;
                onPointClick(idx, labels[idx]);
              }
            }
            : undefined,
          onHover: onPointClick
            ? (e, elements) => {
              if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
            }
            : undefined,
          plugins: {
            legend: { position: 'top', align: 'end', labels: { font: BASE_FONT, color: '#718096', boxWidth: 10, usePointStyle: true } },
            tooltip: {
              backgroundColor: '#172B4D',
              padding: 10,
              cornerRadius: 8,
              titleFont: { ...BASE_FONT, weight: '600' },
              bodyFont: BASE_FONT,
              callbacks: {
                label: (ctx) => {
                  const val = ctx.parsed?.y ?? 0;
                  if (ctx.datasetIndex === 1 && priorLabels[ctx.dataIndex]) {
                    return ` ${ctx.dataset.label} (${priorLabels[ctx.dataIndex]}): ${val}`;
                  }
                  return ` ${ctx.dataset.label}: ${val}`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              border: { color: '#E2E8F0' },
              ticks: { font: BASE_FONT, color: '#64748B', maxRotation: 0, autoSkip: true, maxTicksLimit: 9 },
            },
            y: {
              beginAtZero: true,
              border: { display: false },
              title: { display: true, text: yLabel, font: BASE_FONT, color: '#64748B' },
              ticks: { font: BASE_FONT, color: '#64748B', precision: 0 },
              grid: { color: '#F1F5F9' },
            },
          },
        }}
      />
    </div>
  );
}

export function HorizontalBarChart({
  labels,
  values,
  label = 'Qualified Sessions',
  color = null,
  colors = null,
  multiColor = false,
  highlightedIndices = null,
  height = 240,
  onBarClick = null,
  tooltipMeta = null,
}) {
  if (!labels?.length) {
    return <EmptyState compact title="No ranking data" description="No product interactions matched the selected filters." />;
  }

  const baseBackgrounds = colors
    ? labels.map((_, idx) => colors[idx % colors.length])
    : multiColor && !color
      ? labels.map((_, idx) => CHART_PALETTE[idx % CHART_PALETTE.length])
      : labels.map(() => color || CHART_PALETTE[0]);

  const barBackgrounds = highlightedIndices && highlightedIndices.size > 0
    ? baseBackgrounds.map((c, idx) => (highlightedIndices.has(idx) ? c : hexToRgba(ANALYTICS_COLORS.neutral, 0.35)))
    : baseBackgrounds;

  return (
    <div style={{ height }} role="img" aria-label={`Horizontal bar chart showing ${label}`}>
      <Bar
        data={{
          labels,
          datasets: [
            {
              label,
              data: values,
              backgroundColor: barBackgrounds,
              borderRadius: 4,
              barThickness: labels.length > 6 ? 13 : 16,
            },
          ],
        }}
        options={{
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 350 },
          onClick: onBarClick
            ? (_, elements) => {
              if (elements?.length > 0) {
                const idx = elements[0].index;
                onBarClick(idx, labels[idx]);
              }
            }
            : undefined,
          onHover: onBarClick
            ? (e, elements) => {
              if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
            }
            : undefined,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#0F172A',
              padding: 10,
              cornerRadius: 8,
              callbacks: tooltipMeta
                ? {
                  label: (ctx) => {
                    const val = ctx.parsed?.x ?? 0;
                    const meta = tooltipMeta[ctx.dataIndex];
                    return meta ? ` ${label}: ${val} · ${meta}` : ` ${label}: ${val}`;
                  },
                }
                : undefined,
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              border: { display: false },
              title: { display: true, text: label, font: BASE_FONT, color: '#64748B' },
              ticks: { font: BASE_FONT, color: '#64748B', precision: 0 },
              grid: { color: '#F1F5F9' },
            },
            y: {
              border: { display: false },
              grid: { display: false },
              ticks: {
                font: BASE_FONT,
                color: '#0F172A',
                autoSkip: false,
                callback(value) {
                  const lbl = String(this.getLabelForValue(value) ?? '');
                  return lbl.length > 28 ? `${lbl.slice(0, 26)}…` : lbl;
                },
              },
            },
          },
        }}
      />
    </div>
  );
}

export function VerticalBarChart({
  labels,
  datasets,
  yLabel = 'Qualified Sessions',
  height = 235,
  multiColor = false,
  onBarClick = null,
}) {
  if (!labels?.length) {
    return <EmptyState compact title="No comparison data" description="No engagement data recorded for this selection." />;
  }

  return (
    <div style={{ height }} role="img" aria-label={`Bar chart showing ${yLabel}`}>
      <Bar
        data={{
          labels,
          datasets: datasets.map((d, idx) => ({
            label: d.label,
            data: d.data,
            backgroundColor: d.colors
              ? d.colors
              : multiColor && datasets.length === 1
                ? labels.map((_, i) => CHART_PALETTE[i % CHART_PALETTE.length])
                : d.color || CHART_PALETTE[idx % CHART_PALETTE.length],
            borderRadius: 4,
          })),
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 350 },
          onClick: onBarClick
            ? (_, elements) => {
              if (elements?.length > 0) {
                const idx = elements[0].index;
                onBarClick(idx, labels[idx]);
              }
            }
            : undefined,
          onHover: onBarClick
            ? (e, elements) => {
              if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
            }
            : undefined,
          plugins: {
            legend: { display: datasets.length > 1, position: 'top', align: 'end', labels: { font: BASE_FONT, color: '#718096', boxWidth: 10, usePointStyle: true } },
            tooltip: { backgroundColor: '#172B4D', padding: 10, cornerRadius: 8 },
          },
          scales: {
            x: {
              border: { color: '#E5EAF1' },
              grid: { display: false },
              ticks: { font: BASE_FONT, color: '#718096', maxRotation: 0, autoSkip: true, maxTicksLimit: 12 },
            },
            y: {
              beginAtZero: true,
              border: { display: false },
              title: { display: true, text: yLabel, font: BASE_FONT, color: '#718096' },
              ticks: { font: BASE_FONT, color: '#718096', precision: 0 },
              grid: { color: '#EEF2F7' },
            },
          },
        }}
      />
    </div>
  );
}

export function DonutChart({ labels, values, colors = CHART_PALETTE, height = 230, onSliceClick = null }) {
  const wrapRef = useRef(null);
  const [compactLegend, setCompactLegend] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth < 540 : false)
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 600;
      setCompactLegend(w < 420);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = (values || []).reduce((a, b) => a + b, 0);
  if (!labels?.length || total === 0) {
    return <EmptyState compact title="No distribution data" description="Zero qualified sessions in the active window." />;
  }

  const maxVal = Math.max(...values);
  const topPct = total > 0 ? Math.round((maxVal / total) * 100) : 0;
  const maxIdx = values.indexOf(maxVal);
  const topLabel = labels[maxIdx] || '';
  const effectiveHeight = compactLegend ? Math.max(height, 270) : height;

  return (
    <div ref={wrapRef} style={{ height: effectiveHeight }} className="relative w-full" role="img" aria-label="Engagement distribution chart">
      <Doughnut
        data={{
          labels,
          datasets: [
            {
              data: values,
              backgroundColor: labels.map((_, idx) => colors[idx % colors.length]),
              borderWidth: 2,
              borderColor: '#FFFFFF',
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 350 },
          cutout: '66%',
          onClick: onSliceClick
            ? (_, elements) => {
              if (elements?.length > 0) {
                const idx = elements[0].index;
                onSliceClick(idx, labels[idx]);
              }
            }
            : undefined,
          onHover: onSliceClick
            ? (e, elements) => {
              if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
            }
            : undefined,
          plugins: {
            legend: {
              position: compactLegend ? 'bottom' : 'right',
              labels: { font: BASE_FONT, color: '#718096', boxWidth: 10, usePointStyle: true, padding: compactLegend ? 8 : 10 },
            },
            tooltip: {
              backgroundColor: '#172B4D',
              padding: 10,
              cornerRadius: 8,
              callbacks: {
                label: (ctx) => {
                  const val = ctx.parsed || 0;
                  const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
                  return ` ${ctx.label}: ${val} sessions (${pct}%)`;
                },
              },
            },
          },
        }}
      />
      <div
        className={`pointer-events-none absolute flex flex-col items-center justify-center text-center px-2 ${
          compactLegend ? 'top-0 bottom-[26%] inset-x-0' : 'inset-y-0 left-0 right-[34%]'
        }`}
      >
        <span className="text-[20px] font-bold text-[#172B4D] leading-none tabular-nums">{topPct}%</span>
        <span className="text-[10px] font-medium text-[#718096] truncate max-w-[78px] mt-1">{topLabel}</span>
      </div>
    </div>
  );
}

export function StackedBarChart({
  labels,
  datasets,
  yLabel = 'Sessions',
  height = 250,
  onBarClick = null,
}) {
  if (!labels?.length || !datasets?.some((d) => d.data?.some((v) => v > 0))) {
    return <EmptyState compact title="No composition data" description="No records match the current filters." />;
  }

  return (
    <div style={{ height }} role="img" aria-label={`Stacked bar chart showing ${yLabel}`}>
      <Bar
        data={{
          labels,
          datasets: datasets.map((d, idx) => ({
            label: d.label,
            data: d.data,
            backgroundColor: d.color || CHART_PALETTE[idx % CHART_PALETTE.length],
            borderRadius: 3,
          })),
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 300 },
          onClick: onBarClick
            ? (_, elements) => {
                if (elements?.length > 0) {
                  const idx = elements[0].index;
                  const dsIdx = elements[0].datasetIndex;
                  onBarClick(idx, labels[idx], datasets[dsIdx]?.label);
                }
              }
            : undefined,
          onHover: onBarClick
            ? (e, elements) => {
                if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
              }
            : undefined,
          plugins: {
            legend: { position: 'top', align: 'end', labels: { font: BASE_FONT, color: '#718096', boxWidth: 10, usePointStyle: true } },
            tooltip: { backgroundColor: '#172B4D', padding: 10, cornerRadius: 8 },
          },
          scales: {
            x: {
              stacked: true,
              border: { color: '#E5EAF1' },
              grid: { display: false },
              ticks: { font: BASE_FONT, color: '#718096', maxRotation: 20, autoSkip: false },
            },
            y: {
              stacked: true,
              beginAtZero: true,
              border: { display: false },
              title: { display: true, text: yLabel, font: BASE_FONT, color: '#718096' },
              ticks: { font: BASE_FONT, color: '#718096', precision: 0 },
              grid: { color: '#EEF2F7' },
            },
          },
        }}
      />
    </div>
  );
}

export function ScatterPlotChart({
  points = [],
  xLabel = 'Qualified Sessions',
  yLabel = 'POS Units Sold',
  height = 260,
  onPointClick = null,
}) {
  if (!points?.length) {
    return <EmptyState compact title="No correlation points" description="No matching product telemetry & sales points in this window." />;
  }

  return (
    <div style={{ height }} role="img" aria-label={`Scatter plot comparing ${xLabel} vs ${yLabel}`}>
      <Scatter
        data={{
          datasets: [
            {
              label: `${xLabel} vs ${yLabel}`,
              data: points.map((p) => ({ x: p.x, y: p.y, meta: p })),
              backgroundColor: points.map((p, idx) => hexToRgba(p.color || MULTI_COLOR_PALETTE[idx % MULTI_COLOR_PALETTE.length], 0.78)),
              borderColor: points.map((p, idx) => p.color || MULTI_COLOR_PALETTE[idx % MULTI_COLOR_PALETTE.length]),
              pointRadius: 5,
              pointHoverRadius: 7,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 280 },
          onClick: onPointClick
            ? (_, elements) => {
                if (elements?.length > 0) {
                  const pt = points[elements[0].index];
                  if (pt) onPointClick(pt);
                }
              }
            : undefined,
          onHover: onPointClick
            ? (e, elements) => {
                if (e.native?.target) e.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
              }
            : undefined,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#172B4D',
              padding: 10,
              cornerRadius: 8,
              callbacks: {
                label: (ctx) => {
                  const m = ctx.raw?.meta;
                  if (!m) return `${ctx.parsed.x}, ${ctx.parsed.y}`;
                  return ` ${m.label}: ${ctx.parsed.x} sess · ${ctx.parsed.y} POS sold`;
                },
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              title: { display: true, text: xLabel, font: BASE_FONT, color: '#718096' },
              ticks: { font: BASE_FONT, color: '#718096' },
              grid: { color: '#EEF2F7' },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: yLabel, font: BASE_FONT, color: '#718096' },
              ticks: { font: BASE_FONT, color: '#718096', precision: 0 },
              grid: { color: '#EEF2F7' },
            },
          },
        }}
      />
    </div>
  );
}
