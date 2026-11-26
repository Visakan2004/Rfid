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
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { Download, ExternalLink, Maximize2, MoreHorizontal } from 'lucide-react';
import { EmptyState, Modal } from './ui/Primitives.jsx';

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

// Cohesive Enterprise Royal-Blue & Semantic Multi-Series Palette
export const CHART_PALETTE = [
  '#2563EB', // Primary Royal Blue
  '#0D9488', // Complementary Teal (e.g. Men's Wear / Secondary series)
  '#3B82F6', // Sky Blue
  '#F59E0B', // Amber (Morning / Warning)
  '#64748B', // Cool Slate (Neutral / Other)
  '#16A34A', // Success Green
  '#1D4ED8', // Deep Royal Blue
  '#0284C7', // Cerulean Blue
];

export const HOUR_DAYPART_COLOR = (hour) => {
  if (hour >= 6 && hour < 12) return '#60A5FA'; // Morning: Soft Sky Blue
  if (hour >= 12 && hour < 17) return '#2563EB'; // Afternoon: Royal Blue
  if (hour >= 17 && hour < 23) return '#1D4ED8'; // Evening Peak: Deep Royal Blue
  return '#CBD5E1'; // Off-hours: Soft Slate
};

function hexToRgba(hex, alpha = 0.1) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return `rgba(37, 99, 235, ${alpha})`;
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
      <section className={`bg-white rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#CBD5E1] transition-colors flex flex-col ${className}`}>
        <div className="px-5 py-4 border-b border-[#F1F5F9] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-[#172033] leading-snug">{title}</h3>
            {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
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
        <div className="p-5 flex-1">{children}</div>
      </section>

      <Modal open={expanded} onClose={() => setExpanded(false)} title={title} subtitle={subtitle} maxWidth="max-w-5xl">
        <div className="min-h-[420px]">{expandedChildren || children}</div>
      </Modal>
    </>
  );
}

export function TrendLineChart({ labels, datasets, yLabel = 'Dress Sessions', height = 270, onPointClick = null, priorLabels = [] }) {
  if (!labels?.length || !datasets?.some((d) => d.data?.length > 0)) {
    return <EmptyState title="No trend data" description="No qualified dress sessions recorded in this date range." />;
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
            legend: { position: 'top', align: 'end', labels: { font: BASE_FONT, color: '#64748B', boxWidth: 10, usePointStyle: true } },
            tooltip: {
              backgroundColor: '#172033',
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
  label = 'Sessions',
  color = null,
  colors = null,
  multiColor = false,
  height = 270,
  onBarClick = null,
}) {
  if (!labels?.length) {
    return <EmptyState title="No ranking data" description="No dress interactions matched the selected filters." />;
  }

  const barBackgrounds = colors
    ? labels.map((_, idx) => colors[idx % colors.length])
    : multiColor && !color
      ? labels.map((_, idx) => CHART_PALETTE[idx % CHART_PALETTE.length])
      : color || CHART_PALETTE[0];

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
              barThickness: 16,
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
            tooltip: { backgroundColor: '#172033', padding: 10, cornerRadius: 8 },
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
              ticks: { font: BASE_FONT, color: '#172033' },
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
  yLabel = 'Dress Sessions',
  height = 260,
  multiColor = false,
  onBarClick = null,
}) {
  if (!labels?.length) {
    return <EmptyState title="No comparison data" description="No dress engagement data recorded for this selection." />;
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
            legend: { display: datasets.length > 1, position: 'top', align: 'end', labels: { font: BASE_FONT, color: '#64748B', boxWidth: 10, usePointStyle: true } },
            tooltip: { backgroundColor: '#172033', padding: 10, cornerRadius: 8 },
          },
          scales: {
            x: {
              border: { color: '#E2E8F0' },
              grid: { display: false },
              ticks: { font: BASE_FONT, color: '#64748B', maxRotation: 0, autoSkip: true, maxTicksLimit: 12 },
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

export function DonutChart({ labels, values, colors = CHART_PALETTE, height = 250, onSliceClick = null }) {
  const total = (values || []).reduce((a, b) => a + b, 0);
  if (!labels?.length || total === 0) {
    return <EmptyState title="No distribution data" description="Zero dress sessions in the active period." />;
  }

  return (
    <div style={{ height }} role="img" aria-label="Dress engagement distribution chart">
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
          cutout: '64%',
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
            legend: { position: 'right', labels: { font: BASE_FONT, color: '#64748B', boxWidth: 10, usePointStyle: true, padding: 10 } },
            tooltip: {
              backgroundColor: '#172033',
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
    </div>
  );
}
