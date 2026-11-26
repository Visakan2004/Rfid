import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Calendar, ChevronDown, Filter, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useFilters } from '../../context/FilterContext.jsx';

const DATE_LABELS = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
  '90d': 'Last 90 Days',
  this_month: 'This Month',
  previous_month: 'Previous Month',
  custom: 'Custom Range',
};

const SOURCE_LABELS = {
  all: 'All Telemetry',
  live: 'Live Hardware Only',
  simulated: 'Simulated Only',
};

export function FilterBar({
  showReader = true,
  showDressAttributes = true,
  showDataSource = true,
  showZone = true,
  showPrimaryDateStore = true,
  collapsibleAdvanced = false,
  compact = false,
}) {
  const { filters, updateFilter, resetFilters, catalog } = useFilters();
  const [advancedOpen, setAdvancedOpen] = useState(!collapsibleAdvanced);

  const filteredZones = filters.storeId
    ? catalog.zones.filter((z) => String(z.store_id) === String(filters.storeId))
    : catalog.zones;
  const filteredReaders = filters.storeId
    ? catalog.readers.filter((r) => String(r.store_id) === String(filters.storeId))
    : catalog.readers;
  const filteredCategories = filters.department
    ? (catalog.categories || []).filter((c) => c.department === filters.department)
    : (catalog.categories || []);

  const selectCls =
    'h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#2563EB] border border-[#E2E8F0] rounded-lg text-[#172033] focus:outline-none focus:border-[#2563EB] transition-colors cursor-pointer';

  const chips = [];
  if (filters.datePreset !== '30d') {
    chips.push({
      key: 'datePreset',
      label: `Date: ${DATE_LABELS[filters.datePreset] || filters.datePreset}`,
      onRemove: () => updateFilter({ datePreset: '30d', startDate: '', endDate: '' }),
    });
  }
  if (filters.department) {
    chips.push({
      key: 'department',
      label: `Department: ${filters.department === 'men' ? "Men's Wear" : "Women's Wear"}`,
      onRemove: () => updateFilter({ department: '' }),
    });
  }
  if (filters.categoryId) {
    const catName = (catalog.categories || []).find((c) => String(c.id) === String(filters.categoryId))?.name || `Category #${filters.categoryId}`;
    chips.push({
      key: 'categoryId',
      label: `Category: ${catName}`,
      onRemove: () => updateFilter({ categoryId: '' }),
    });
  }
  if (filters.storeId) {
    const storeName = catalog.stores.find((s) => String(s.id) === String(filters.storeId))?.name || `Store #${filters.storeId}`;
    chips.push({
      key: 'storeId',
      label: `Boutique: ${storeName}`,
      onRemove: () => updateFilter({ storeId: '' }),
    });
  }
  if (filters.zoneId) {
    const zoneName = catalog.zones.find((z) => String(z.id) === String(filters.zoneId))?.name || `Zone #${filters.zoneId}`;
    chips.push({
      key: 'zoneId',
      label: `Zone: ${zoneName}`,
      onRemove: () => updateFilter({ zoneId: '' }),
    });
  }
  if (filters.dressType) {
    chips.push({
      key: 'dressType',
      label: `Subcategory: ${filters.dressType}`,
      onRemove: () => updateFilter({ dressType: '' }),
    });
  }
  if (filters.dressSize) {
    chips.push({
      key: 'dressSize',
      label: `Size: ${filters.dressSize}`,
      onRemove: () => updateFilter({ dressSize: '' }),
    });
  }
  if (filters.dressColor) {
    chips.push({
      key: 'dressColor',
      label: `Colour: ${filters.dressColor}`,
      onRemove: () => updateFilter({ dressColor: '' }),
    });
  }
  if (filters.readerId) {
    const readerCode = catalog.readers.find((r) => String(r.id) === String(filters.readerId))?.reader_code || `Reader #${filters.readerId}`;
    chips.push({
      key: 'readerId',
      label: `Reader: ${readerCode}`,
      onRemove: () => updateFilter({ readerId: '' }),
    });
  }
  if (filters.dataSource !== 'all') {
    chips.push({
      key: 'dataSource',
      label: `Source: ${SOURCE_LABELS[filters.dataSource] || filters.dataSource}`,
      onRemove: () => updateFilter({ dataSource: 'all' }),
    });
  }

  const advancedCount = [
    filters.categoryId,
    filters.zoneId,
    filters.dressType,
    filters.dressSize,
    filters.dressColor,
    filters.readerId,
    filters.dataSource !== 'all' ? filters.dataSource : '',
  ].filter(Boolean).length;

  return (
    <div className="space-y-2.5 mb-6">
      <div
        className={`bg-white border border-[#E2E8F0] rounded-xl px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
          compact ? 'py-2' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {collapsibleAdvanced ? (
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className={`h-8 px-3 rounded-lg text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  advancedOpen || advancedCount > 0
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                <span>Advanced Filters</span>
                {advancedCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold">
                    {advancedCount}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#64748B] mr-1">
                <Filter className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                <span className="hidden sm:inline">Filters:</span>
              </div>
            )}

            {showPrimaryDateStore && (
              <>
                <div className="inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#64748B] hidden sm:block" aria-hidden="true" />
                  <select
                    aria-label="Date range preset"
                    value={filters.datePreset}
                    onChange={(e) => updateFilter({ datePreset: e.target.value })}
                    className={selectCls}
                  >
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="7d">Last 7 Days</option>
                    <option value="30d">Last 30 Days</option>
                    <option value="90d">Last 90 Days</option>
                    <option value="this_month">This Month</option>
                    <option value="previous_month">Previous Month</option>
                    <option value="custom">Custom Range</option>
                  </select>
                </div>

                {filters.datePreset === 'custom' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      aria-label="Start date"
                      value={filters.startDate}
                      onChange={(e) => updateFilter({ startDate: e.target.value })}
                      className={selectCls}
                    />
                    <span className="text-[12px] text-[#94A3B8]">to</span>
                    <input
                      type="date"
                      aria-label="End date"
                      value={filters.endDate}
                      onChange={(e) => updateFilter({ endDate: e.target.value })}
                      className={selectCls}
                    />
                  </div>
                )}

                <select
                  aria-label="Filter by department"
                  value={filters.department}
                  onChange={(e) => updateFilter({ department: e.target.value })}
                  className={selectCls}
                >
                  <option value="">All Fashion</option>
                  <option value="men">Men&apos;s Wear</option>
                  <option value="women">Women&apos;s Wear</option>
                </select>

                <select
                  aria-label="Filter by store"
                  value={filters.storeId}
                  onChange={(e) => updateFilter({ storeId: e.target.value })}
                  className={selectCls}
                >
                  <option value="">All Boutiques</option>
                  {catalog.stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </>
            )}

            {collapsibleAdvanced && filters.datePreset === 'custom' && !showPrimaryDateStore && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Start date"
                  value={filters.startDate}
                  onChange={(e) => updateFilter({ startDate: e.target.value })}
                  className={selectCls}
                />
                <span className="text-[12px] text-[#94A3B8]">to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={filters.endDate}
                  onChange={(e) => updateFilter({ endDate: e.target.value })}
                  className={selectCls}
                />
              </div>
            )}

            {!collapsibleAdvanced && (
              <>
                {showDressAttributes && filteredCategories.length > 0 && (
                  <select aria-label="Filter by category" value={filters.categoryId} onChange={(e) => updateFilter({ categoryId: e.target.value })} className={selectCls}>
                    <option value="">All Categories</option>
                    {filteredCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {filters.department ? c.name : `${c.department === 'men' ? "Men's" : "Women's"} • ${c.name}`}
                      </option>
                    ))}
                  </select>
                )}
                {showZone && (
                  <select aria-label="Filter by store zone" value={filters.zoneId} onChange={(e) => updateFilter({ zoneId: e.target.value })} className={selectCls}>
                    <option value="">All Zones</option>
                    {filteredZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressTypes.length > 0 && (
                  <select aria-label="Filter by subcategory" value={filters.dressType} onChange={(e) => updateFilter({ dressType: e.target.value })} className={selectCls}>
                    <option value="">All Subcategories</option>
                    {catalog.dressTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressSizes.length > 0 && (
                  <select aria-label="Filter by size" value={filters.dressSize} onChange={(e) => updateFilter({ dressSize: e.target.value })} className={selectCls}>
                    <option value="">All Sizes</option>
                    {catalog.dressSizes.map((sz) => <option key={sz} value={sz}>Size {sz}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressColors.length > 0 && (
                  <select aria-label="Filter by colour" value={filters.dressColor} onChange={(e) => updateFilter({ dressColor: e.target.value })} className={selectCls}>
                    <option value="">All Colours</option>
                    {catalog.dressColors.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
                {showReader && (
                  <select aria-label="Filter by RFID reader" value={filters.readerId} onChange={(e) => updateFilter({ readerId: e.target.value })} className={selectCls}>
                    <option value="">All Readers</option>
                    {filteredReaders.map((r) => <option key={r.id} value={r.id}>{r.reader_code} — {r.name}</option>)}
                  </select>
                )}
                {showDataSource && (
                  <select aria-label="Filter by data source" value={filters.dataSource} onChange={(e) => updateFilter({ dataSource: e.target.value })} className={selectCls}>
                    <option value="all">Source: All Events</option>
                    <option value="live">Live Hardware Only</option>
                    <option value="simulated">Simulated Only</option>
                  </select>
                )}
              </>
            )}

            {/* Quick removable chips shown inline when collapsible bar is compact */}
            {collapsibleAdvanced && !advancedOpen && chips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {chips.map((c) => (
                  <span
                    key={c.key}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-medium text-[#1D4ED8]"
                  >
                    <span>{c.label}</span>
                    <button
                      type="button"
                      onClick={c.onRemove}
                      className="hover:text-[#172033] rounded-full p-0.5"
                      aria-label={`Remove ${c.label}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {chips.length > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Reset Filters
            </button>
          )}
        </div>

        {/* Collapsible Advanced Panel */}
        <AnimatePresence initial={false}>
          {collapsibleAdvanced && advancedOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="overflow-hidden"
            >
              <div className="pt-3 mt-2.5 border-t border-[#F1F5F9] flex flex-wrap items-center gap-2">
                {showDressAttributes && filteredCategories.length > 0 && (
                  <select aria-label="Filter by category" value={filters.categoryId} onChange={(e) => updateFilter({ categoryId: e.target.value })} className={selectCls}>
                    <option value="">All Categories</option>
                    {filteredCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {filters.department ? c.name : `${c.department === 'men' ? "Men's" : "Women's"} • ${c.name}`}
                      </option>
                    ))}
                  </select>
                )}
                {showZone && (
                  <select aria-label="Filter by store zone" value={filters.zoneId} onChange={(e) => updateFilter({ zoneId: e.target.value })} className={selectCls}>
                    <option value="">All Zones</option>
                    {filteredZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressTypes.length > 0 && (
                  <select aria-label="Filter by subcategory" value={filters.dressType} onChange={(e) => updateFilter({ dressType: e.target.value })} className={selectCls}>
                    <option value="">All Subcategories</option>
                    {catalog.dressTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressSizes.length > 0 && (
                  <select aria-label="Filter by dress size" value={filters.dressSize} onChange={(e) => updateFilter({ dressSize: e.target.value })} className={selectCls}>
                    <option value="">All Sizes</option>
                    {catalog.dressSizes.map((sz) => <option key={sz} value={sz}>Size {sz}</option>)}
                  </select>
                )}
                {showDressAttributes && catalog.dressColors.length > 0 && (
                  <select aria-label="Filter by dress colour" value={filters.dressColor} onChange={(e) => updateFilter({ dressColor: e.target.value })} className={selectCls}>
                    <option value="">All Colours</option>
                    {catalog.dressColors.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
                {showReader && (
                  <select aria-label="Filter by RFID reader" value={filters.readerId} onChange={(e) => updateFilter({ readerId: e.target.value })} className={selectCls}>
                    <option value="">All Readers</option>
                    {filteredReaders.map((r) => <option key={r.id} value={r.id}>{r.reader_code} — {r.name}</option>)}
                  </select>
                )}
                {showDataSource && (
                  <select aria-label="Filter by data source" value={filters.dataSource} onChange={(e) => updateFilter({ dataSource: e.target.value })} className={selectCls}>
                    <option value="all">Source: All Events</option>
                    <option value="live">Live Hardware Only</option>
                    <option value="simulated">Simulated Only</option>
                  </select>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Removable Chips Strip when expanded or standard FilterBar */}
      {(!collapsibleAdvanced || advancedOpen) && chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          <span className="text-[11px] font-medium text-[#64748B] mr-0.5">Active:</span>
          {chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-medium text-[#1D4ED8]"
            >
              <span>{c.label}</span>
              <button
                type="button"
                onClick={c.onRemove}
                className="hover:text-[#172033] rounded-full p-0.5 cursor-pointer"
                aria-label={`Remove ${c.label}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
