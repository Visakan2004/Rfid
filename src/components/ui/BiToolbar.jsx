import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  Download,
  Edit2,
  FilterX,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useFilters } from '../../context/FilterContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { apiRequest } from '../../api/client.js';

const BI_REPORT_LINKS = [
  { label: 'Executive Overview', path: '/dashboard', match: ['/dashboard'] },
  { label: 'Department Analysis', path: '/analytics/departments', match: ['/analytics/departments'] },
  { label: 'Product Intelligence', path: '/products/performance', match: ['/products/performance', '/products'] },
  { label: 'Colour & Size', path: '/products/colours', match: ['/products/colours', '/products/sizes'] },
  { label: 'RFID Analytics', path: '/rfid/zx-oh', match: ['/rfid/zx-oh'] },
  { label: 'Smart Mirror', path: '/rfid/smart-mirror', match: ['/rfid/smart-mirror'] },
  { label: 'Sales Analytics', path: '/analytics/sales', match: ['/analytics/sales'] },
  { label: 'Store Zones', path: '/ai-intelligence?tab=zones', match: ['/ai-intelligence', '/stores/zone-performance'] },
];

export function BiToolbar({
  reportType = 'product_performance',
  comparisonEnabled = false,
  onToggleComparison = null,
  showExport = true,
  showReportNav = false,
  backToPath = null,
  backLabel = 'Back to Report',
}) {
  const {
    effectiveFilters,
    crossFilter,
    setCrossFilterMode,
    clearCrossFilter,
    drillUp,
    bookmarks,
    saveBookmark,
    restoreBookmark,
    renameBookmark,
    deleteBookmark,
  } = useFilters();

  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [bmOpen, setBmOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [exporting, setExporting] = useState('');

  async function handleExport(format) {
    setExporting(format);
    try {
      const res = await fetch('/api/reports/export', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': document.cookie.match(/csrfToken=([^;]+)/)?.[1] || '',
        },
        body: JSON.stringify({
          reportType,
          format,
          filters: effectiveFilters,
        }),
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stylehub_${reportType}_${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Export ready', `Filtered ${format.toUpperCase()} downloaded.`);
    } catch (err) {
      toast.error('Export failed', err.message);
    } finally {
      setExporting('');
    }
  }

  return (
    <div className="bg-white border border-[#E5EAF1] rounded-xl px-4 py-2.5 space-y-2.5 shadow-[0_1px_2px_rgba(23,43,77,0.04)] mb-4">
      {showReportNav && (
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto pb-2 border-b border-[#E5EAF1]">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#718096] mr-1 shrink-0">Reports:</span>
          {BI_REPORT_LINKS.map((item) => {
            const active =
              item.path.includes('?tab=zones')
                ? location.pathname === '/ai-intelligence' && location.search.includes('tab=zones')
                : item.match.some((m) => location.pathname === m);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className={`px-2.5 py-1.5 sm:py-1 rounded-lg text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#EAF1FF] text-[#2864DC] border border-[#C7DAFC] font-semibold'
                    : 'text-[#718096] hover:text-[#172B4D] hover:bg-[#F6F8FC] border border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {backToPath && (
          <button
            type="button"
            onClick={() => navigate(backToPath)}
            className="h-8 px-2.5 rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] hover:bg-[#EAF1FF] text-[12px] font-semibold text-[#172B4D] hover:text-[#2864DC] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{backLabel}</span>
          </button>
        )}

        {/* Saved Bookmarks Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setBmOpen((v) => !v)}
            className={`h-8 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              bmOpen
                ? 'bg-[#EAF1FF] border-[#C7DAFC] text-[#2864DC]'
                : 'bg-[#F6F8FC] border-[#E5EAF1] text-[#172B4D] hover:bg-[#EAF1FF] hover:text-[#2864DC]'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5 text-[#2864DC]" />
            <span>Bookmarks ({bookmarks.length})</span>
          </button>

          {bmOpen && (
            <div className="absolute left-0 top-10 sm:top-9 z-40 w-80 max-w-[calc(100vw-2.5rem)] bg-white border border-[#E5EAF1] rounded-xl shadow-[0_8px_24px_rgba(23,43,77,0.12)] p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#172B4D]">Saved Filter Views</span>
                <button type="button" onClick={() => setBmOpen(false)} className="text-[#718096] hover:text-[#172B4D]">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Name current filter view..."
                  className="flex-1 h-8 px-2.5 text-[12px] rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] text-[#172B4D] focus:outline-none focus:border-[#2864DC]"
                />
                <button
                  type="button"
                  onClick={() => {
                    saveBookmark(newName, location.pathname);
                    setNewName('');
                    toast.success('Bookmark saved', 'Filter state preserved locally.');
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#2864DC] hover:bg-[#1E52BA] text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Save
                </button>
              </div>

              <div className="max-h-52 overflow-y-auto divide-y divide-[#EEF2F7]">
                {bookmarks.length === 0 ? (
                  <p className="text-[11.5px] text-[#718096] py-3 text-center">No saved bookmarks yet.</p>
                ) : (
                  bookmarks.map((bm) => (
                    <div key={bm.id} className="py-2 flex items-center justify-between gap-2">
                      {editingId === bm.id ? (
                        <div className="flex items-center gap-1 flex-1">
                          <input
                            type="text"
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            className="flex-1 h-7 px-2 text-[12px] border border-[#2864DC] rounded bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              renameBookmark(bm.id, editText);
                              setEditingId(null);
                            }}
                            className="p-1 text-[#15966A]"
                            aria-label="Save bookmark name"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const restored = restoreBookmark(bm.id);
                            setBmOpen(false);
                            toast.info('View restored', bm.name);
                            if (restored?.route && restored.route !== location.pathname) {
                              navigate(restored.route);
                            }
                          }}
                          className="text-left flex-1 min-w-0 hover:text-[#2864DC] cursor-pointer"
                        >
                          <div className="text-[12.5px] font-semibold text-[#172B4D] truncate">{bm.name}</div>
                          <div className="text-[10.5px] text-[#718096]">
                            {bm.filters?.datePreset || '30d'} · {bm.filters?.department || 'All Depts'}
                          </div>
                        </button>
                      )}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(bm.id);
                            setEditText(bm.name);
                          }}
                          className="p-1 text-[#718096] hover:text-[#2864DC]"
                          aria-label="Rename bookmark"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteBookmark(bm.id)}
                          className="p-1 text-[#718096] hover:text-[#DC4C4C]"
                          aria-label="Delete bookmark"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Cross-Filter vs Cross-Highlight Mode */}
        <div className="inline-flex rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] p-0.5 text-[11.5px]">
          {[
            ['filter', 'Cross-Filter'],
            ['highlight', 'Cross-Highlight'],
          ].map(([mKey, label]) => (
            <button
              key={mKey}
              type="button"
              onClick={() => setCrossFilterMode(mKey)}
              className={`px-2 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                crossFilter.mode === mKey ? 'bg-[#2864DC] text-white font-semibold' : 'text-[#718096] hover:text-[#172B4D]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Period Comparison Toggle */}
        {onToggleComparison && (
          <button
            type="button"
            onClick={onToggleComparison}
            className={`h-8 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              comparisonEnabled
                ? 'bg-[#EAF1FF] border-[#C7DAFC] text-[#2864DC] font-semibold'
                : 'bg-[#F6F8FC] border-[#E5EAF1] text-[#718096] hover:text-[#2864DC]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Compare Period</span>
          </button>
        )}

        {/* Active Cross-Filter Pill + Drill Up */}
        {crossFilter.dimension && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EAF1FF] border border-[#C7DAFC] text-[11px] font-semibold text-[#2864DC]">
            <Sparkles className="w-3 h-3" />
            <span>
              {crossFilter.mode === 'highlight' ? 'Highlighted' : 'Filtered'}: {crossFilter.labels.join(', ')}
            </span>
            {crossFilter.drillStack?.length > 1 && (
              <button
                type="button"
                onClick={drillUp}
                className="ml-1 inline-flex items-center gap-0.5 text-[#172B4D] hover:underline cursor-pointer"
                title="Drill Up"
              >
                <ArrowUp className="w-3 h-3" /> Up
              </button>
            )}
            <button
              type="button"
              onClick={clearCrossFilter}
              className="ml-0.5 hover:text-[#DC4C4C] cursor-pointer"
              aria-label="Clear visual selection"
              title="Clear selection"
            >
              <FilterX className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Filtered CSV / Excel Exports */}
      {showExport && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={Boolean(exporting)}
            onClick={() => handleExport('csv')}
            className="h-8 px-2.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#EAF1FF] text-[12px] font-medium text-[#172B4D] hover:text-[#2864DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting === 'csv' ? 'Exporting…' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(exporting)}
            onClick={() => handleExport('xlsx')}
            className="h-8 px-2.5 rounded-lg border border-[#C7DAFC] bg-[#EAF1FF] hover:bg-[#DCE8FF] text-[12px] font-semibold text-[#2864DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting === 'xlsx' ? 'Exporting…' : 'Export Excel'}</span>
          </button>
        </div>
      )}
      </div>
    </div>
  );
}
