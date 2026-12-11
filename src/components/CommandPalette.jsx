import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { DEPARTMENT_LABELS } from '../utils/catalogueTaxonomy.js';
import {
  ArrowRight,
  Calendar,
  Compass,
  MapPin,
  Radio,
  RotateCcw,
  Search,
  Shirt,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { ADMIN_NAV, MAIN_NAV, SECTION_TABS, SETTINGS_NAV } from '../config/navigation.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

export default function CommandPalette({ open, onClose }) {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { updateFilter, resetFilters } = useFilters();
  const toast = useToast();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setResults(null);
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults(null);
      return;
    }
    let active = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/search?q=${encodeURIComponent(query.trim())}`);
        if (active) setResults(res);
      } catch {
        if (active) setResults(null);
      } finally {
        if (active) setLoading(false);
      }
    }, 160);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [open, query]);

  const pageItems = useMemo(() => {
    const all = [
      ...MAIN_NAV.filter((m) => !m.perm || hasPermission(m.perm)).map((m) => ({
        label: m.label,
        path: m.path,
        group: 'Main Navigation',
      })),
      ...Object.entries(SECTION_TABS).flatMap(([secKey, items]) =>
        items
          .filter((it) => !it.perm || hasPermission(it.perm))
          .map((it) => ({ ...it, group: secKey.replace('_', ' ') }))
      ),
      ...ADMIN_NAV.items
        .filter((it) => !it.perm || hasPermission(it.perm))
        .map((it) => ({ ...it, group: 'Administration' })),
      ...SETTINGS_NAV.items
        .filter((it) => !it.perm || hasPermission(it.perm))
        .map((it) => ({ ...it, group: 'Settings' })),
    ];
    const dedup = [];
    const seen = new Set();
    for (const p of all) {
      if (!seen.has(p.path)) {
        seen.add(p.path);
        dedup.push(p);
      }
    }
    if (!query.trim()) return dedup.slice(0, 6);
    const q = query.toLowerCase();
    return dedup.filter(
      (p) => p.label.toLowerCase().includes(q) || p.group.toLowerCase().includes(q)
    );
  }, [hasPermission, query]);

  const quickActions = useMemo(() => {
    const actions = [
      {
        id: 'date-today',
        label: 'Filter: Today',
        hint: 'Switch active dashboard & analytics window to Today',
        icon: Calendar,
        run: () => {
          updateFilter({ datePreset: 'today' });
          toast.success('Date filter updated', 'Showing Today telemetry.');
        },
      },
      {
        id: 'date-7d',
        label: 'Filter: Last 7 Days',
        hint: 'Switch active window to trailing 7 days',
        icon: Calendar,
        run: () => {
          updateFilter({ datePreset: '7d' });
          toast.success('Date filter updated', 'Showing Last 7 Days.');
        },
      },
      {
        id: 'date-30d',
        label: 'Filter: Last 30 Days',
        hint: 'Switch active window to trailing 30 days',
        icon: Calendar,
        run: () => {
          updateFilter({ datePreset: '30d' });
          toast.success('Date filter updated', 'Showing Last 30 Days.');
        },
      },
      {
        id: 'reset-filters',
        label: 'Reset All Filters',
        hint: 'Clear collection, zone, product, and reader filters',
        icon: RotateCcw,
        run: () => {
          resetFilters();
          toast.info('Filters reset', 'Restored default 30-day StyleHub Fashion Store scope.');
        },
      },
    ];

    if (hasPermission('rfid.ingest')) {
      actions.unshift({
        id: 'simulate-5',
        label: 'Emit 5 Simulated Fashion Events',
        hint: "Trigger instant simulated Men's & Women's RFID tag reads",
        icon: Zap,
        run: async () => {
          try {
            const res = await apiRequest('/api/rfid/simulate', { method: 'POST', body: { count: 5 } });
            toast.success('Simulated fashion events emitted', `${res.processed} reads processed.`);
          } catch (err) {
            toast.error('Simulation failed', err.message);
          }
        },
      });
    }

    if (!query.trim()) return actions;
    const q = query.toLowerCase();
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [hasPermission, query, resetFilters, toast, updateFilter]);

  const flatList = useMemo(() => {
    const items = [];
    if (results?.products?.length) {
      results.products.forEach((p) =>
        items.push({
          key: `prod-${p.id}`,
          section: 'Fashion Products',
          title: p.name,
          subtitle: `${p.sku} • ${DEPARTMENT_LABELS[p.department] || p.department} • ${p.category_name || p.subcategory || 'Fashion'}`,
          imageUrl: p.image_url,
          icon: Shirt,
          action: () => navigate(`/products/performance?productId=${p.id}`),
        })
      );
    }
    if (results?.readers?.length) {
      results.readers.forEach((r) =>
        items.push({
          key: `rdr-${r.id}`,
          section: 'RFID Readers',
          title: r.name,
          subtitle: `${r.reader_code} • ${r.status}`,
          icon: Radio,
          action: () => navigate('/rfid'),
        })
      );
    }
    if (results?.zones?.length) {
      results.zones.forEach((z) =>
        items.push({
          key: `zone-${z.id}`,
          section: 'Store Zones',
          title: z.name,
          subtitle: z.store_name,
          icon: MapPin,
          action: () => navigate('/stores/zone-performance'),
        })
      );
    }
    if (results?.tags?.length) {
      results.tags.forEach((t) =>
        items.push({
          key: `tag-${t.id}`,
          section: 'RFID Tags',
          title: t.epc,
          subtitle: `Status: ${t.status}`,
          icon: Tag,
          action: () => navigate('/rfid/zx-oh'),
        })
      );
    }
    pageItems.forEach((p) =>
      items.push({
        key: `nav-${p.path}`,
        section: 'Navigation',
        title: p.label,
        subtitle: p.group,
        icon: Compass,
        action: () => navigate(p.path),
      })
    );
    quickActions.forEach((a) =>
      items.push({
        key: `act-${a.id}`,
        section: 'Quick Actions',
        title: a.label,
        subtitle: a.hint,
        icon: a.icon,
        action: a.run,
      })
    );
    return items;
  }, [navigate, pageItems, quickActions, results]);

  useEffect(() => {
    setActiveIndex(0);
  }, [flatList.length]);

  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (flatList.length ? (i + 1) % flatList.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (flatList.length ? (i - 1 + flatList.length) % flatList.length : 0));
      } else if (e.key === 'Enter' && flatList[activeIndex]) {
        e.preventDefault();
        flatList[activeIndex].action();
        onClose();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, flatList, onClose, open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-slate-900/40 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Global Command Palette"
            className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center gap-3">
              <Search className="w-4 h-4 text-[#2563EB] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search dresses, SKUs, RFID tags, readers, or jump to any page..."
                className="flex-1 text-[14px] text-[#172033] placeholder:text-[#94A3B8] focus:outline-none bg-transparent"
              />
              {loading && (
                <span className="text-[11px] text-[#64748B]">Searching...</span>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-md text-[#94A3B8] hover:text-[#172033] hover:bg-[#F8FAFC]"
                aria-label="Close command palette"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto p-2 space-y-1">
              {flatList.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[#64748B]">
                  No matching dresses, devices, or pages found.
                </div>
              ) : (
                flatList.map((item, idx) => {
                  const Icon = item.icon;
                  const showHeader = idx === 0 || flatList[idx - 1].section !== item.section;
                  const isActive = idx === activeIndex;
                  return (
                    <React.Fragment key={item.key}>
                      {showHeader && (
                        <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                          {item.section}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          item.action();
                          onClose();
                        }}
                        className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          isActive ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#172033] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              className="w-8 h-8 rounded-lg object-contain bg-white border border-[#E2E8F0] shrink-0"
                            />
                          ) : (
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                isActive ? 'bg-[#DBEAFE] text-[#2563EB]' : 'bg-[#F8FAFC] text-[#64748B]'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{item.title}</div>
                            <div className="text-[11px] text-[#64748B] truncate">{item.subtitle}</div>
                          </div>
                        </div>
                        <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#2563EB]' : 'text-[#CBD5E1]'}`} />
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[#F1F5F9] bg-[#F8FAFC] flex items-center justify-between text-[11px] text-[#64748B]">
              <div className="flex items-center gap-3">
                <span><kbd className="px-1.5 py-0.5 bg-white border border-[#E2E8F0] rounded text-[10px]">↑↓</kbd> Navigate</span>
                <span><kbd className="px-1.5 py-0.5 bg-white border border-[#E2E8F0] rounded text-[10px]">Enter</kbd> Select</span>
                <span><kbd className="px-1.5 py-0.5 bg-white border border-[#E2E8F0] rounded text-[10px]">Esc</kbd> Close</span>
              </div>
              <span>RetailPulse Command</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
