import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEPARTMENT_SHORT_LABELS } from '../utils/catalogueTaxonomy.js';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart2,
  Check,
  Clock,
  Eye,
  GitCompare,
  History,
  Layers,
  Minus,
  Search,
  Shirt,
} from 'lucide-react';
import { Button, Card, EmptyState, Modal, StatusBadge } from './ui.jsx';

function resolveSafeProductImage(item) {
  const url = item?.image_url;
  if (!url) return null;
  if (item?.department === 'men' && (url.includes('/images/dresses/') || url.includes('/wmn-'))) return null;
  if (item?.department === 'women' && url.includes('/men-')) return null;
  return url;
}

export default function DressGallery({
  dresses = [],
  products = null,
  onSelectDress,
  onSelectProduct,
  initialLimit = 8,
  title = 'Fashion Collection Gallery',
  subtitle = 'Interactive SKU showcase across Men\'s Wear & Women\'s Wear ranked by RFID telemetry',
}) {
  const items = products || dresses;
  const handleSelect = onSelectProduct || onSelectDress;
  const navigate = useNavigate();
  const [sortBy, setSortBy] = useState('most');
  const [deptFilter, setDeptFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(initialLimit);
  const [compareIds, setCompareIds] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const deptCounts = useMemo(() => ({
    all: items.length,
    men: items.filter((d) => d.department === 'men').length,
    women: items.filter((d) => !d.department || d.department === 'women').length,
  }), [items]);

  const categories = useMemo(() => {
    const scoped = deptFilter === 'all'
      ? items
      : items.filter((d) => (d.department || 'women') === deptFilter);
    const cats = Array.from(new Set(scoped.map((d) => d.category_name || d.subcategory || d.dress_type).filter(Boolean)));
    return ['All', ...cats];
  }, [items, deptFilter]);

  const maxSessions = useMemo(
    () => Math.max(1, ...items.map((d) => d.sessions || 0)),
    [items]
  );

  const filteredAndSorted = useMemo(() => {
    let list = [...items];
    if (deptFilter !== 'all') {
      list = list.filter((d) => (d.department || 'women') === deptFilter);
    }
    if (categoryFilter !== 'All') {
      list = list.filter((d) => (d.category_name || d.subcategory || d.dress_type) === categoryFilter);
    }
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter(
        (d) =>
          d.name?.toLowerCase().includes(q) ||
          d.sku?.toLowerCase().includes(q) ||
          d.category_name?.toLowerCase().includes(q) ||
          d.subcategory?.toLowerCase().includes(q) ||
          d.brand?.toLowerCase().includes(q) ||
          d.color?.toLowerCase().includes(q) ||
          d.dress_color?.toLowerCase().includes(q) ||
          d.size?.toLowerCase().includes(q) ||
          d.dress_size?.toLowerCase().includes(q)
      );
    }

    switch (sortBy) {
      case 'least':
        list.sort((a, b) => (a.sessions || 0) - (b.sessions || 0));
        break;
      case 'duration':
        list.sort((a, b) => (b.avg_duration_sec || 0) - (a.avg_duration_sec || 0));
        break;
      case 'newest':
        list.sort((a, b) => (b.id || 0) - (a.id || 0));
        break;
      case 'most':
      default:
        list.sort((a, b) => (b.sessions || 0) - (a.sessions || 0));
        break;
    }
    return list;
  }, [items, deptFilter, categoryFilter, query, sortBy]);

  const visibleItems = filteredAndSorted.slice(0, visibleCount);
  const hasMore = visibleItems.length < filteredAndSorted.length;
  const compareItems = useMemo(
    () => items.filter((d) => compareIds.includes(d.id)),
    [items, compareIds]
  );

  function toggleCompare(e, id) {
    e.stopPropagation();
    setCompareIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 4
          ? [...prev, id]
          : prev
    );
  }

  return (
    <>
      <Card
        title={title}
        subtitle={`${subtitle} • Showing ${visibleItems.length} of ${filteredAndSorted.length} products`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {compareIds.length >= 2 && (
              <Button
                variant="tertiary"
                size="sm"
                icon={GitCompare}
                onClick={() => setCompareOpen(true)}
              >
                Compare ({compareIds.length})
              </Button>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisibleCount(initialLimit);
                }}
                placeholder="Search SKU, brand, colour..."
                aria-label="Filter fashion gallery"
                className="h-8 w-44 sm:w-52 pl-8 pr-2.5 text-[12px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033] placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#2563EB] transition-colors"
              />
            </div>

            <select
              aria-label="Sort products"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer"
            >
              <option value="most">Most Interacted</option>
              <option value="least">Least Interacted</option>
              <option value="duration">Highest Avg Duration</option>
              <option value="newest">Newest Products</option>
            </select>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Department Tabs + Category Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
            <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
              {[
                { key: 'all', label: `All (${deptCounts.all})` },
                { key: 'men', label: `Men's Wear (${deptCounts.men})` },
                { key: 'women', label: `Women's Wear (${deptCounts.women})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setDeptFilter(tab.key);
                    setCategoryFilter('All');
                    setVisibleCount(initialLimit);
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    deptFilter === tab.key
                      ? 'bg-white text-[#2563EB] shadow-xs font-semibold'
                      : 'text-[#64748B] hover:text-[#2563EB]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {compareIds.length > 0 && (
              <button
                type="button"
                onClick={() => setCompareIds([])}
                className="text-[11px] font-medium text-[#64748B] hover:text-[#2563EB] cursor-pointer"
              >
                Clear selection ({compareIds.length}/4)
              </button>
            )}
          </div>

          {categories.length > 2 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {categories.map((cat) => {
                const active = categoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(cat);
                      setVisibleCount(initialLimit);
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                        : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}

          {visibleItems.length === 0 ? (
            <EmptyState
              title="No matching fashion products"
              description="Try clearing your search or selecting All categories."
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {visibleItems.map((d) => {
                const hasTrend = d.growthPct !== null && d.growthPct !== undefined;
                const isPos = hasTrend && d.growthPct > 0;
                const isNeg = hasTrend && d.growthPct < 0;
                const isCompared = compareIds.includes(d.id);
                const intensityPct = Math.round(((d.sessions || 0) / maxSessions) * 100);
                const imgUrl = resolveSafeProductImage(d);
                const deptLabel = DEPARTMENT_SHORT_LABELS[d.department] || d.department || 'Apparel';
                const sz = d.size || d.dress_size;
                const clr = d.color || d.dress_color || '-';
                const catLabel = d.category_name || d.subcategory || d.dress_type || 'Fashion';

                return (
                  <article
                    key={d.id}
                    onClick={() => handleSelect?.(d.id)}
                    className={`group relative rounded-xl border bg-white transition-all duration-200 overflow-hidden flex flex-col cursor-pointer ${
                      isCompared
                        ? 'border-[#2563EB] ring-2 ring-[#2563EB]/20 shadow-md'
                        : 'border-[#E2E8F0] hover:border-[#2563EB]/60 hover:shadow-md'
                    }`}
                  >
                    {/* Studio Image Container */}
                    <div className="relative aspect-[4/3] w-full bg-white border-b border-[#F1F5F9] overflow-hidden flex items-center justify-center p-3">
                      {imgUrl ? (
                        <img
                          src={imgUrl}
                          alt={d.name}
                          loading="lazy"
                          className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <Shirt className="w-12 h-12 text-[#94A3B8]" />
                      )}

                      {/* Rank & Department Badges */}
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1">
                        {d.rank && (
                          <span className="px-2 py-0.5 rounded-full bg-white/95 border border-[#E2E8F0] text-[11px] font-semibold text-[#172033] shadow-xs">
                            #{d.rank}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            d.department === 'men'
                              ? 'bg-teal-50/95 border-teal-200 text-teal-700'
                              : 'bg-[#EFF6FF]/95 border-[#BFDBFE] text-[#1D4ED8]'
                          }`}
                        >
                          {deptLabel}
                        </span>
                      </div>

                      {/* Quick Compare Toggle + Trend Pill */}
                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                        {hasTrend && (
                          <span
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              isPos
                                ? 'bg-emerald-50 border-emerald-200 text-[#16A34A]'
                                : isNeg
                                  ? 'bg-red-50 border-red-200 text-[#DC2626]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                            }`}
                          >
                            {isPos ? <ArrowUpRight className="w-3 h-3" /> : isNeg ? <ArrowDownRight className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
                            {isPos ? `+${d.growthPct}%` : `${d.growthPct}%`}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => toggleCompare(e, d.id)}
                          aria-label={isCompared ? `Remove ${d.name} from comparison` : `Add ${d.name} to comparison`}
                          title={isCompared ? 'Selected for comparison' : 'Compare up to 4 products'}
                          className={`w-6 h-6 rounded-full border flex items-center justify-center transition-all cursor-pointer ${
                            isCompared
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : 'bg-white/90 border-[#E2E8F0] text-[#64748B] opacity-0 group-hover:opacity-100 hover:border-[#2563EB] hover:text-[#2563EB]'
                          }`}
                        >
                          {isCompared ? <Check className="w-3.5 h-3.5" /> : <GitCompare className="w-3 h-3" />}
                        </button>
                      </div>

                      {/* Hover Contextual Actions */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute inset-x-2.5 bottom-2.5 opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 flex items-center justify-center gap-1.5 bg-white/95 backdrop-blur-xs border border-[#E2E8F0] rounded-lg p-1.5 shadow-sm"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelect?.(d.id)}
                          className="flex-1 px-2 py-1 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                          title="View Analytics"
                        >
                          <BarChart2 className="w-3 h-3" /> Analytics
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/products/performance?productId=${d.id}`)}
                          className="px-2 py-1 rounded-md hover:bg-[#EFF6FF] text-[#64748B] hover:text-[#2563EB] text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                          title="View Product Details"
                        >
                          <Eye className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate('/analytics/sessions')}
                          className="px-2 py-1 rounded-md hover:bg-[#EFF6FF] text-[#64748B] hover:text-[#2563EB] text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                          title="View Interaction History"
                        >
                          <History className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Card Details */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-mono text-[11px] text-[#64748B]">{d.sku}</span>
                          {sz && <StatusBadge status="info" label={sz} />}
                        </div>
                        <h4 className="text-[13px] font-semibold text-[#172033] group-hover:text-[#2563EB] transition-colors line-clamp-2 leading-snug">
                          {d.name}
                        </h4>
                        <p className="text-[12px] text-[#64748B] mt-1 truncate">
                          {catLabel} • {clr}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <div className="h-1 rounded-full bg-[#F1F5F9] overflow-hidden" title={`${intensityPct}% of top product demand`}>
                          <div
                            className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                            style={{ width: `${intensityPct}%` }}
                          />
                        </div>
                        <div className="pt-1 border-t border-[#F1F5F9] grid grid-cols-2 gap-2 text-[12px]">
                          <div className="flex items-center gap-1.5 text-[#172033]">
                            <Layers className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                            <span className="font-semibold tabular-nums">{d.sessions || 0}</span>
                            <span className="text-[#64748B] text-[11px]">sessions</span>
                          </div>
                          <div className="flex items-center justify-end gap-1.5 text-[#64748B]">
                            <Clock className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                            <span className="font-medium text-[#172033] tabular-nums">{d.avg_duration_sec || 0}s</span>
                            <span className="text-[11px]">avg</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9]">
            <span className="text-[12px] text-[#64748B]">
              Displaying {visibleItems.length} of {filteredAndSorted.length} catalog products
            </span>
            <div className="flex items-center gap-2">
              {hasMore && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setVisibleCount((c) => c + 8)}
                >
                  Load More Products ({filteredAndSorted.length - visibleItems.length} remaining)
                </Button>
              )}
              {visibleCount > initialLimit && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setVisibleCount(initialLimit)}
                >
                  Show Less
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Side-by-Side Quick Comparison Modal */}
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Side-by-Side Product Comparison"
        subtitle={`Comparing ${compareItems.length} selected fashion SKUs across RFID interaction telemetry`}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-5">
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${compareItems.length >= 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-4`}>
            {compareItems.map((d) => {
              const cmpImg = resolveSafeProductImage(d);
              return (
                <div key={d.id} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 flex flex-col gap-3">
                  <div className="aspect-square rounded-lg bg-white border border-[#E2E8F0] p-2 flex items-center justify-center">
                    {cmpImg ? (
                      <img src={cmpImg} alt={d.name} className="w-full h-full object-contain" />
                    ) : (
                      <Shirt className="w-10 h-10 text-[#94A3B8]" />
                    )}
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-[#64748B]">{d.sku} • {DEPARTMENT_SHORT_LABELS[d.department] || d.department}</div>
                    <div className="text-[13px] font-semibold text-[#172033] leading-snug mt-0.5">{d.name}</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      {d.category_name || d.subcategory || d.dress_type} • Size {d.size || d.dress_size} • {d.color || d.dress_color}
                    </div>
                  </div>
                  <div className="space-y-1.5 pt-2 border-t border-[#E2E8F0] text-[12px]">
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Sessions</span>
                      <strong className="text-[#2563EB] tabular-nums">{d.sessions || 0}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Avg Duration</span>
                      <strong className="text-[#172033] tabular-nums">{d.avg_duration_sec || 0}s</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Share</span>
                      <strong className="text-[#172033] tabular-nums">{d.engagementSharePct || 0}%</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Period Trend</span>
                      <strong className={d.growthPct >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
                        {d.growthPct !== null && d.growthPct !== undefined ? `${d.growthPct >= 0 ? '+' : ''}${d.growthPct}%` : 'N/A'}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between items-center pt-3 border-t border-[#F1F5F9]">
            <Button variant="ghost" size="sm" onClick={() => { setCompareIds([]); setCompareOpen(false); }}>
              Clear Comparison
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setCompareOpen(false);
                navigate('/products/compare');
              }}
            >
              Open Full Comparison Tool
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
