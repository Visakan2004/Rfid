import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Calendar, Check, ChevronDown, Filter, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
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
  imported: 'Imported Historical (Synthetic)',
};

const DEPT_LABELS = {
  men: "Men's Wear",
  women: "Women's Wear",
  kids: "Kids' Wear",
  boys: "Boys' Wear",
  girls: "Girls' Wear",
  baby: 'Baby Wear',
};

const DEPT_SHORT = {
  men: "Men's",
  women: "Women's",
  kids: "Kids'",
  boys: "Boys'",
  girls: "Girls'",
  baby: 'Baby',
};

function MultiSelectPopover({ label, options = [], selectedValues = [], onApply, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(selectedValues);
  const [q, setQ] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    setDraft(selectedValues);
  }, [selectedValues]);

  useEffect(() => {
    function handleOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  if (options.length === 0) return null;
  const count = selectedValues.length;
  const visible = q.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()))
    : options;

  const toggleVal = (val) => {
    const s = String(val);
    setDraft((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`h-9 sm:h-8 px-2.5 text-[12px] font-medium border rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
          count > 0
            ? 'bg-[#EAF1FF] border-[#C7DAFC] text-[#2864DC] font-semibold'
            : 'bg-[#F6F8FC] hover:bg-[#EAF1FF] border-[#E5EAF1] text-[#172B4D]'
        }`}
      >
        <span>{count > 0 ? `${label} (${count})` : label}</span>
        <ChevronDown className="w-3.5 h-3.5 text-[#718096]" />
      </button>

      {open && (
        <div className="absolute left-0 top-10 sm:top-9 z-40 w-60 max-w-[calc(100vw-2.5rem)] bg-white border border-[#E5EAF1] rounded-xl shadow-[0_8px_24px_rgba(23,43,77,0.12)] p-2 space-y-2">
          {options.length > 6 && (
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Filter ${label.toLowerCase()}...`}
              className="w-full h-7 px-2 text-[11.5px] rounded-md border border-[#E5EAF1] bg-[#F6F8FC] focus:outline-none focus:border-[#2864DC]"
            />
          )}
          <div className="max-h-48 overflow-y-auto space-y-0.5">
            {visible.map((o) => {
              const sVal = String(o.value);
              const checked = draft.includes(sVal);
              return (
                <button
                  key={sVal}
                  type="button"
                  onClick={() => toggleVal(sVal)}
                  className={`w-full px-2 py-1.5 rounded-md text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer ${
                    checked ? 'bg-[#EAF1FF] text-[#2864DC] font-semibold' : 'text-[#172B4D] hover:bg-[#F6F8FC]'
                  }`}
                >
                  <span className="truncate">{o.label}</span>
                  {checked && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
          <div className="pt-1.5 border-t border-[#EEF2F7] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setDraft([]);
                onApply([]);
                setOpen(false);
              }}
              className="text-[11px] font-medium text-[#718096] hover:text-[#DC4C4C] cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                setOpen(false);
              }}
              className="h-7 px-2.5 rounded-md bg-[#2864DC] hover:bg-[#1E52BA] text-white text-[11.5px] font-semibold cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FilterBar({
  showReader = true,
  showDressAttributes = true,
  showDataSource = true,
  showZone = true,
  showPrimaryDateStore = true,
  showDataSourceInPrimary = false,
  showBiControls = true,
  collapsibleAdvanced = false,
  compact = false,
  clearLabel = 'Reset Filters',
}) {
  const { filters, updateFilter, resetFilters, catalog, applicableFilters } = useFilters();
  const [advancedOpen, setAdvancedOpen] = useState(!collapsibleAdvanced);

  // Prune dropdown options strictly to applicable ones when server BI metadata is available
  const rawZones = catalog.zones || [];
  const rawReaders = catalog.readers || [];
  const filteredZones = applicableFilters?.zones?.length
    ? rawZones.filter((z) => applicableFilters.zones.some((az) => Number(az.id) === Number(z.id)))
    : rawZones;
  const filteredReaders = applicableFilters?.readers?.length
    ? rawReaders.filter((r) => applicableFilters.readers.some((ar) => Number(ar.id) === Number(r.id)))
    : rawReaders;

  const baseCategories = applicableFilters?.categories?.length
    ? (catalog.categories || []).filter((c) => applicableFilters.categories.some((ac) => Number(ac.id) === Number(c.id)))
    : (catalog.categories || []);

  const activeDepts = filters.departments?.length
    ? filters.departments
    : (filters.department ? [filters.department] : []);

  const filteredCategories = activeDepts.length
    ? baseCategories.filter((c) => {
        if (activeDepts.includes('kids') && ['boys', 'girls', 'baby', 'kids'].includes(c.department)) {
          return filters.demographic ? c.department === filters.demographic : true;
        }
        return activeDepts.includes(c.department);
      })
    : baseCategories;

  const filteredSizes = applicableFilters?.sizes?.length
    ? (catalog.dressSizes || []).filter((sz) => applicableFilters.sizes.includes(sz))
    : (catalog.dressSizes || []);

  const filteredColors = applicableFilters?.colors?.length
    ? (catalog.dressColors || []).filter((col) => applicableFilters.colors.includes(col))
    : (catalog.dressColors || []);

  const selectCls =
    'h-9 sm:h-8 max-w-full min-w-0 px-2.5 text-[12px] font-medium bg-[#F6F8FC] hover:bg-[#EAF1FF] hover:text-[#2864DC] border border-[#E5EAF1] rounded-lg text-[#172B4D] focus:outline-none focus:border-[#2864DC] transition-colors cursor-pointer';

  const chips = [];
  if (filters.datePreset !== '30d') {
    chips.push({
      key: 'datePreset',
      label: `Date: ${DATE_LABELS[filters.datePreset] || filters.datePreset}`,
      onRemove: () => updateFilter({ datePreset: '30d', startDate: '', endDate: '' }),
    });
  }
  if (activeDepts.length > 0) {
    chips.push({
      key: 'departments',
      label: `Department: ${activeDepts.map((d) => DEPT_LABELS[d] || d).join(', ')}`,
      onRemove: () => updateFilter({ departments: [], department: '' }),
    });
  }
  if (filters.categoryIds?.length > 0 || filters.categoryId) {
    const ids = filters.categoryIds?.length ? filters.categoryIds : [filters.categoryId];
    const names = ids.map((id) => baseCategories.find((c) => String(c.id) === String(id))?.name || `#${id}`);
    chips.push({
      key: 'categoryId',
      label: `Category: ${names.join(', ')}`,
      onRemove: () => updateFilter({ categoryIds: [], categoryId: '' }),
    });
  }
  if (filters.zoneIds?.length > 0 || filters.zoneId) {
    const ids = filters.zoneIds?.length ? filters.zoneIds : [filters.zoneId];
    const names = ids.map((id) => rawZones.find((z) => String(z.id) === String(id))?.name || `#${id}`);
    chips.push({
      key: 'zoneId',
      label: `Zone: ${names.join(', ')}`,
      onRemove: () => updateFilter({ zoneIds: [], zoneId: '' }),
    });
  }
  if (filters.dressType) {
    chips.push({
      key: 'dressType',
      label: `Subcategory: ${filters.dressType}`,
      onRemove: () => updateFilter({ subcategories: [], dressType: '' }),
    });
  }
  if (filters.sizes?.length > 0 || filters.dressSize) {
    const list = filters.sizes?.length ? filters.sizes : [filters.dressSize];
    chips.push({
      key: 'dressSize',
      label: `Size: ${list.join(', ')}`,
      onRemove: () => updateFilter({ sizes: [], dressSize: '' }),
    });
  }
  if (filters.colors?.length > 0 || filters.dressColor) {
    const list = filters.colors?.length ? filters.colors : [filters.dressColor];
    chips.push({
      key: 'dressColor',
      label: `Colour: ${list.join(', ')}`,
      onRemove: () => updateFilter({ colors: [], dressColor: '' }),
    });
  }
  if (filters.readerIds?.length > 0 || filters.readerId) {
    const ids = filters.readerIds?.length ? filters.readerIds : [filters.readerId];
    const names = ids.map((id) => rawReaders.find((r) => String(r.id) === String(id))?.reader_code || `#${id}`);
    chips.push({
      key: 'readerId',
      label: `Reader: ${names.join(', ')}`,
      onRemove: () => updateFilter({ readerIds: [], readerId: '' }),
    });
  }
  if (filters.deviceType && filters.deviceType !== 'all') {
    chips.push({
      key: 'deviceType',
      label: `Device: ${filters.deviceType === 'smart_mirror' ? 'Smart Mirror' : 'RFID Readers'}`,
      onRemove: () => updateFilter({ deviceType: 'all' }),
    });
  }
  if (filters.eventType && filters.eventType !== 'all') {
    chips.push({
      key: 'eventType',
      label: `Event: ${filters.eventType}`,
      onRemove: () => updateFilter({ eventType: 'all' }),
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
    filters.categoryIds?.length || filters.categoryId,
    filters.zoneIds?.length || filters.zoneId,
    filters.dressType,
    filters.sizes?.length || filters.dressSize,
    filters.colors?.length || filters.dressColor,
    filters.readerIds?.length || filters.readerId,
    filters.deviceType !== 'all' ? filters.deviceType : '',
    filters.eventType !== 'all' ? filters.eventType : '',
    !showDataSourceInPrimary && filters.dataSource !== 'all' ? filters.dataSource : '',
  ].filter(Boolean).length;

  const totalActiveCount = chips.length;

  const invalidCustomDates =
    filters.datePreset === 'custom' &&
    Boolean(filters.startDate) &&
    Boolean(filters.endDate) &&
    filters.startDate > filters.endDate;

  return (
    <div className="space-y-2 mb-4">
      {invalidCustomDates && (
        <div role="alert" className="px-3.5 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[12px] text-[#DC4C4C] flex items-center justify-between gap-2">
          <span>Invalid custom date range: start date ({filters.startDate}) is after end date ({filters.endDate}).</span>
          <button
            type="button"
            onClick={() => updateFilter({ datePreset: '30d', startDate: '', endDate: '' })}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Reset to Last 30 Days
          </button>
        </div>
      )}
      <div
        className={`bg-white border border-[#E5EAF1] rounded-xl px-4 py-2.5 shadow-[0_1px_2px_rgba(23,43,77,0.04)] ${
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
                    ? 'bg-[#EAF1FF] border-[#C7DAFC] text-[#2864DC]'
                    : 'bg-[#F6F8FC] border-[#E5EAF1] text-[#172B4D] hover:bg-[#EAF1FF] hover:text-[#2864DC]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#2864DC]" aria-hidden="true" />
                <span>Filters</span>
                {advancedCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#2864DC] text-white text-[10px] font-semibold">
                    {advancedCount}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#718096] mr-1">
                <Filter className="w-3.5 h-3.5 text-[#2864DC]" aria-hidden="true" />
                <span className="hidden sm:inline">Filters:</span>
              </div>
            )}

            {showPrimaryDateStore && (
              <>
                <div className="inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#718096] hidden sm:block" aria-hidden="true" />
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="date"
                      aria-label="Start date"
                      value={filters.startDate}
                      onChange={(e) => updateFilter({ startDate: e.target.value })}
                      className={selectCls}
                    />
                    <span className="text-[12px] text-[#718096]">to</span>
                    <input
                      type="date"
                      aria-label="End date"
                      value={filters.endDate}
                      onChange={(e) => updateFilter({ endDate: e.target.value })}
                      className={selectCls}
                    />
                  </div>
                )}

                {showBiControls ? (
                  <MultiSelectPopover
                    label="Departments"
                    options={[
                      { value: 'men', label: "Men's Wear" },
                      { value: 'women', label: "Women's Wear" },
                      { value: 'kids', label: "Kids' Wear" },
                    ]}
                    selectedValues={activeDepts}
                    onApply={(vals) => updateFilter({ departments: vals, demographic: '' })}
                  />
                ) : (
                  <select
                    aria-label="Filter by department"
                    value={['boys', 'girls', 'baby'].includes(filters.department) ? 'kids' : filters.department}
                    onChange={(e) => updateFilter({ department: e.target.value, demographic: '' })}
                    className={selectCls}
                  >
                    <option value="">All Fashion</option>
                    <option value="men">Men&apos;s Wear</option>
                    <option value="women">Women&apos;s Wear</option>
                    <option value="kids">Kids&apos; Wear</option>
                  </select>
                )}

                {activeDepts.includes('kids') && (
                  <select
                    aria-label="Filter Kids demographic"
                    value={filters.demographic || ''}
                    onChange={(e) => updateFilter({ demographic: e.target.value })}
                    className={selectCls}
                  >
                    <option value="">All Kids</option>
                    <option value="boys">Boys</option>
                    <option value="girls">Girls</option>
                    <option value="baby">Baby</option>
                  </select>
                )}
              </>
            )}

            {!collapsibleAdvanced && (
              <>
                {showDressAttributes && filteredCategories.length > 0 && (
                  showBiControls ? (
                    <MultiSelectPopover
                      label="Categories"
                      options={filteredCategories.map((c) => ({
                        value: c.id,
                        label: activeDepts.length ? c.name : `${DEPT_SHORT[c.department] || c.department} · ${c.name}`,
                      }))}
                      selectedValues={filters.categoryIds || []}
                      onApply={(vals) => updateFilter({ categoryIds: vals })}
                    />
                  ) : (
                    <select aria-label="Filter by category" value={filters.categoryId} onChange={(e) => updateFilter({ categoryId: e.target.value })} className={selectCls}>
                      <option value="">All Categories</option>
                      {filteredCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {filters.department ? c.name : `${DEPT_SHORT[c.department] || c.department} • ${c.name}`}
                        </option>
                      ))}
                    </select>
                  )
                )}
                {showZone && filteredZones.length > 0 && (
                  showBiControls ? (
                    <MultiSelectPopover
                      label="Zones"
                      options={filteredZones.map((z) => ({ value: z.id, label: z.name }))}
                      selectedValues={filters.zoneIds || []}
                      onApply={(vals) => updateFilter({ zoneIds: vals })}
                    />
                  ) : (
                    <select aria-label="Filter by store zone" value={filters.zoneId} onChange={(e) => updateFilter({ zoneId: e.target.value })} className={selectCls}>
                      <option value="">All Zones</option>
                      {filteredZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                    </select>
                  )
                )}
                {showDressAttributes && filteredColors.length > 0 && (
                  showBiControls ? (
                    <MultiSelectPopover
                      label="Colours"
                      options={filteredColors.map((c) => ({ value: c, label: c }))}
                      selectedValues={filters.colors || []}
                      onApply={(vals) => updateFilter({ colors: vals })}
                    />
                  ) : (
                    <select aria-label="Filter by colour" value={filters.dressColor} onChange={(e) => updateFilter({ dressColor: e.target.value })} className={selectCls}>
                      <option value="">All Colours</option>
                      {filteredColors.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  )
                )}
                {showDressAttributes && filteredSizes.length > 0 && (
                  showBiControls ? (
                    <MultiSelectPopover
                      label="Sizes"
                      options={filteredSizes.map((sz) => ({ value: sz, label: sz }))}
                      selectedValues={filters.sizes || []}
                      onApply={(vals) => updateFilter({ sizes: vals })}
                    />
                  ) : (
                    <select aria-label="Filter by size" value={filters.dressSize} onChange={(e) => updateFilter({ dressSize: e.target.value })} className={selectCls}>
                      <option value="">All Sizes</option>
                      {filteredSizes.map((sz) => <option key={sz} value={sz}>Size {sz}</option>)}
                    </select>
                  )
                )}
                {showReader && filteredReaders.length > 0 && (
                  <select aria-label="Filter by RFID reader" value={filters.readerId} onChange={(e) => updateFilter({ readerId: e.target.value })} className={selectCls}>
                    <option value="">All Readers</option>
                    {filteredReaders.map((r) => <option key={r.id} value={r.id}>{r.reader_code} — {r.name}</option>)}
                  </select>
                )}
                {showBiControls && (
                  <>
                    <select aria-label="Filter by device type" value={filters.deviceType || 'all'} onChange={(e) => updateFilter({ deviceType: e.target.value })} className={selectCls}>
                      <option value="all">All Devices</option>
                      <option value="reader">RFID Readers</option>
                      <option value="smart_mirror">Smart Mirror</option>
                    </select>
                    <select aria-label="Filter by event type" value={filters.eventType || 'all'} onChange={(e) => updateFilter({ eventType: e.target.value })} className={selectCls}>
                      <option value="all">All Events</option>
                      <option value="detection">RFID Detections</option>
                      <option value="try_on">Fitting Try-on</option>
                      <option value="mirror">Mirror Session</option>
                      <option value="pos">POS Purchase</option>
                    </select>
                  </>
                )}
                {showDataSource && !showDataSourceInPrimary && (
                  <select aria-label="Filter by data source" value={filters.dataSource} onChange={(e) => updateFilter({ dataSource: e.target.value })} className={selectCls}>
                    <option value="all">Source: All Events</option>
                    <option value="live">Live Hardware Only</option>
                    <option value="simulated">Simulated Only</option>
                    <option value="imported">Imported Historical (Synthetic)</option>
                  </select>
                )}
              </>
            )}
          </div>

          {chips.length > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#718096] hover:text-[#2864DC] hover:bg-[#EAF1FF] inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{clearLabel}</span>
              <span className="px-1.5 py-0.2 rounded-full bg-[#EAF1FF] border border-[#C7DAFC] text-[#2864DC] text-[10px] font-semibold">
                {totalActiveCount}
              </span>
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
              className="overflow-visible"
            >
              <div className="pt-3 mt-2.5 border-t border-[#EEF2F7] flex flex-wrap items-center gap-2">
                {showDressAttributes && filteredCategories.length > 0 && (
                  <MultiSelectPopover
                    label="Categories"
                    options={filteredCategories.map((c) => ({
                      value: c.id,
                      label: activeDepts.length ? c.name : `${DEPT_SHORT[c.department] || c.department} · ${c.name}`,
                    }))}
                    selectedValues={filters.categoryIds || []}
                    onApply={(vals) => updateFilter({ categoryIds: vals })}
                  />
                )}
                {showZone && filteredZones.length > 0 && (
                  <MultiSelectPopover
                    label="Store Zones"
                    options={filteredZones.map((z) => ({ value: z.id, label: z.name }))}
                    selectedValues={filters.zoneIds || []}
                    onApply={(vals) => updateFilter({ zoneIds: vals })}
                  />
                )}
                {showDressAttributes && filteredColors.length > 0 && (
                  <MultiSelectPopover
                    label="Colours"
                    options={filteredColors.map((c) => ({ value: c, label: c }))}
                    selectedValues={filters.colors || []}
                    onApply={(vals) => updateFilter({ colors: vals })}
                  />
                )}
                {showDressAttributes && filteredSizes.length > 0 && (
                  <MultiSelectPopover
                    label="Sizes"
                    options={filteredSizes.map((sz) => ({ value: sz, label: sz }))}
                    selectedValues={filters.sizes || []}
                    onApply={(vals) => updateFilter({ sizes: vals })}
                  />
                )}
                {showReader && filteredReaders.length > 0 && (
                  <MultiSelectPopover
                    label="Readers"
                    options={filteredReaders.map((r) => ({ value: r.id, label: `${r.reader_code} — ${r.name}` }))}
                    selectedValues={filters.readerIds || []}
                    onApply={(vals) => updateFilter({ readerIds: vals })}
                  />
                )}
                {showBiControls && (
                  <>
                    <select aria-label="Filter by device type" value={filters.deviceType || 'all'} onChange={(e) => updateFilter({ deviceType: e.target.value })} className={selectCls}>
                      <option value="all">All Devices</option>
                      <option value="reader">RFID Readers</option>
                      <option value="smart_mirror">Smart Mirror</option>
                    </select>
                    <select aria-label="Filter by event type" value={filters.eventType || 'all'} onChange={(e) => updateFilter({ eventType: e.target.value })} className={selectCls}>
                      <option value="all">All Events</option>
                      <option value="detection">RFID Detections</option>
                      <option value="try_on">Fitting Try-on</option>
                      <option value="mirror">Mirror Session</option>
                      <option value="pos">POS Purchase</option>
                    </select>
                  </>
                )}
                {showDataSource && (
                  <select aria-label="Filter by data source" value={filters.dataSource} onChange={(e) => updateFilter({ dataSource: e.target.value })} className={selectCls}>
                    <option value="all">Source: All Events</option>
                    <option value="live">Live Hardware Only</option>
                    <option value="simulated">Simulated Only</option>
                    <option value="imported">Imported Historical (Synthetic)</option>
                  </select>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Active Filter Chips Strip */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          <span className="text-[11px] font-medium text-[#718096] mr-0.5">Active:</span>
          {chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EAF1FF] border border-[#C7DAFC] text-[11px] font-medium text-[#2864DC]"
            >
              <span>{c.label}</span>
              <button
                type="button"
                onClick={c.onRemove}
                className="hover:text-[#172B4D] rounded-full p-0.5 cursor-pointer"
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
