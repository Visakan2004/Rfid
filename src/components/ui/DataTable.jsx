import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Search,
  X,
} from 'lucide-react';
import { EmptyState } from './Primitives.jsx';

export function DataTable({
  columns,
  rows = [],
  emptyTitle = 'No matching records',
  emptyDescription = 'Try adjusting your search or filter criteria.',
  emptyAction = null,
  pagination = null,
  onPageChange = null,
  searchValue = '',
  onSearchChange = null,
  searchPlaceholder = 'Search records...',
  sortBy = null,
  sortDir = 'DESC',
  onSortChange = null,
  enableColumnToggle = true,
  onRowClick = null,
  toolbarExtra = null,
  compact = false,
}) {
  const [localSortKey, setLocalSortKey] = useState(null);
  const [localSortDir, setLocalSortDir] = useState('asc');
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [hiddenCols, setHiddenCols] = useState(() =>
    new Set(columns.filter((c) => c.defaultHidden).map((c) => c.key))
  );

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.has(c.key)),
    [columns, hiddenCols]
  );

  const toggleColumn = (key) => {
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else if (visibleColumns.length > 2) next.add(key);
      return next;
    });
  };

  const handleSort = (col) => {
    if (!col.sortable && !col.sortKey) return;
    const key = col.sortKey || col.key;
    if (onSortChange) {
      const nextDir = sortBy === key && sortDir === 'DESC' ? 'ASC' : 'DESC';
      onSortChange(key, nextDir);
    } else {
      setLocalSortDir((prev) => (localSortKey === key && prev === 'asc' ? 'desc' : 'asc'));
      setLocalSortKey(key);
    }
  };

  const displayRows = useMemo(() => {
    if (onSortChange || !localSortKey) return rows;
    return [...rows].sort((a, b) => {
      const av = a[localSortKey];
      const bv = b[localSortKey];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv));
      return localSortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, onSortChange, localSortKey, localSortDir]);

  const activeSortKey = onSortChange ? sortBy : localSortKey;
  const activeSortDir = onSortChange ? String(sortDir).toLowerCase() : localSortDir;

  return (
    <div>
      {(onSearchChange || enableColumnToggle || toolbarExtra || pagination) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            {onSearchChange && (
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchValue}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="w-full h-9 pl-9 pr-8 text-[13px] bg-white border border-[#E5EAF1] rounded-lg text-[#172B4D] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2864DC] focus:ring-2 focus:ring-[#2864DC]/15 transition-colors"
                />
                {searchValue && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#2563EB]"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            {toolbarExtra}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {pagination && (
              <span className="text-[12px] text-[#64748B] tabular-nums">
                {pagination.total.toLocaleString()} records
              </span>
            )}
            {enableColumnToggle && columns.length > 4 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setColMenuOpen((v) => !v)}
                  className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] text-[12px] font-medium text-[#172033] inline-flex items-center gap-1.5 transition-colors"
                >
                  <Columns3 className="w-3.5 h-3.5 text-[#64748B]" /> Columns
                </button>
                <AnimatePresence>
                  {colMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-1.5 w-52 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-2 z-30"
                    >
                      <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        Visible Columns
                      </p>
                      <div className="mt-1 space-y-0.5 max-h-60 overflow-y-auto">
                        {columns.map((c) => (
                          <label
                            key={c.key}
                            className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-[#EFF6FF] text-[12px] text-[#172033] cursor-pointer transition-colors"
                          >
                            <input
                              type="checkbox"
                              checked={!hiddenCols.has(c.key)}
                              onChange={() => toggleColumn(c.key)}
                              className="rounded border-[#E2E8F0] text-[#2563EB]"
                            />
                            <span className="truncate">{c.label || c.key}</span>
                          </label>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>
      )}

      {displayRows.length === 0 ? (
        <EmptyState
          title={searchValue ? 'No results matched your search' : emptyTitle}
          description={
            searchValue
              ? `No records matched "${searchValue}". Clear your search or adjust active filters.`
              : emptyDescription
          }
          action={
            searchValue ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB]"
              >
                Clear Search
              </button>
            ) : (
              emptyAction
            )
          }
        />
      ) : (
        <>
        {visibleColumns.length > 4 && (
          <div className="sm:hidden text-[11px] text-[#718096] mb-1.5">
            Swipe horizontally to view all columns
          </div>
        )}
        <div className="overflow-x-auto max-h-[600px] border border-[#E5EAF1] rounded-xl bg-white">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#F6F8FC] border-b border-[#E5EAF1]">
              <tr>
                {visibleColumns.map((col) => {
                  const key = col.sortKey || col.key;
                  const canSort = Boolean(col.sortable || col.sortKey);
                  const isSorted = activeSortKey === key;
                  return (
                    <th
                      key={col.key}
                      className={`${compact ? 'px-2.5 py-2.5 text-[11.5px]' : 'px-4 py-3 text-[12px]'} font-semibold text-[#718096] whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : ''
                      }`}
                    >
                      {canSort ? (
                        <button
                          type="button"
                          onClick={() => handleSort(col)}
                          className={`inline-flex items-center gap-1 hover:text-[#2864DC] transition-colors ${
                            col.align === 'right' ? 'flex-row-reverse' : ''
                          }`}
                        >
                          <span>{col.label}</span>
                          {isSorted ? (
                            activeSortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#2864DC]" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-[#2864DC]" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-[#94A3B8]" />
                          )}
                        </button>
                      ) : (
                        col.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className={`divide-y divide-[#EEF2F7] ${compact ? 'text-[12.5px]' : 'text-[13px]'}`}>
              {displayRows.map((row, idx) => (
                <tr
                  key={row.id ?? idx}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onRowClick(row);
                    }
                  } : undefined}
                  className={`min-h-[46px] transition-colors hover:bg-[#EAF1FF]/60 ${
                    onRowClick ? 'cursor-pointer focus-visible:outline-none focus-visible:bg-[#EAF1FF]' : ''
                  }`}
                >
                  {visibleColumns.map((col) => (
                    <td
                      key={col.key}
                      className={`${compact ? 'px-2.5 py-2.5' : 'px-4 py-3'} text-[#172B4D] align-middle ${
                        col.align === 'right' ? 'text-right tabular-nums' : ''
                      } ${col.className || ''}`}
                    >
                      {col.render ? col.render(row) : (row[col.key] ?? '-')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {pagination && pagination.totalPages > 1 && onPageChange && (
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12px] text-[#64748B]">
          <span>
            Showing page <strong className="text-[#172033]">{pagination.page}</strong> of{' '}
            <strong className="text-[#172033]">{pagination.totalPages}</strong> ({pagination.total.toLocaleString()} total)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange(pagination.page - 1)}
              className="h-9 sm:h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:text-[#2563EB] text-[#172033] font-medium disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => onPageChange(pagination.page + 1)}
              className="h-9 sm:h-8 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:text-[#2563EB] text-[#172033] font-medium disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 transition-colors"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
