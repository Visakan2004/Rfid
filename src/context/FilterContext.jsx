import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../api/client.js';
import { useAuth } from './AuthContext.jsx';

const FilterContext = createContext(null);
const STORAGE_KEY = 'retailpulse_fashion_filters_v5';
const BOOKMARKS_KEY = 'stylehub_bi_bookmarks_v1';

export const DEFAULT_FILTERS = {
  datePreset: '30d',
  startDate: '',
  endDate: '',
  zoneId: '',
  zoneIds: [],
  department: '',
  departments: [],
  demographic: '',
  categoryId: '',
  categoryIds: [],
  dressType: '',
  subcategories: [],
  dressSize: '',
  sizes: [],
  dressColor: '',
  colors: [],
  readerId: '',
  readerIds: [],
  deviceType: 'all',
  eventType: 'all',
  dataSource: 'all',
};

const EMPTY_CROSS_FILTER = {
  dimension: null,
  values: [],
  labels: [],
  sourceChart: '',
  mode: 'filter', // 'filter' | 'highlight'
  drillStack: [],
};

const SCALAR_URL_KEYS = [
  'datePreset', 'startDate', 'endDate', 'zoneId',
  'department', 'demographic', 'categoryId', 'dressType', 'dressSize', 'dressColor',
  'readerId', 'deviceType', 'eventType', 'dataSource',
];

function parseCsvList(str) {
  if (!str) return [];
  return [...new Set(String(str).split(',').map((s) => s.trim()).filter(Boolean))];
}

function normalizeMultiSync(next, patch) {
  // Sync singular <-> plural lists deterministically
  if (patch.departments !== undefined) {
    next.departments = [...new Set(patch.departments.filter(Boolean))];
    next.department = next.departments.length === 1 ? next.departments[0] : '';
  } else if (patch.department !== undefined) {
    next.departments = patch.department ? [patch.department] : [];
  }

  if (patch.categoryIds !== undefined) {
    next.categoryIds = [...new Set(patch.categoryIds.map(String).filter(Boolean))];
    next.categoryId = next.categoryIds.length === 1 ? next.categoryIds[0] : '';
  } else if (patch.categoryId !== undefined) {
    next.categoryIds = patch.categoryId ? [String(patch.categoryId)] : [];
  }

  if (patch.zoneIds !== undefined) {
    next.zoneIds = [...new Set(patch.zoneIds.map(String).filter(Boolean))];
    next.zoneId = next.zoneIds.length === 1 ? next.zoneIds[0] : '';
  } else if (patch.zoneId !== undefined) {
    next.zoneIds = patch.zoneId ? [String(patch.zoneId)] : [];
  }

  if (patch.readerIds !== undefined) {
    next.readerIds = [...new Set(patch.readerIds.map(String).filter(Boolean))];
    next.readerId = next.readerIds.length === 1 ? next.readerIds[0] : '';
  } else if (patch.readerId !== undefined) {
    next.readerIds = patch.readerId ? [String(patch.readerId)] : [];
  }

  if (patch.colors !== undefined) {
    next.colors = [...new Set(patch.colors.filter(Boolean))];
    next.dressColor = next.colors.length === 1 ? next.colors[0] : '';
  } else if (patch.dressColor !== undefined) {
    next.colors = patch.dressColor ? [patch.dressColor] : [];
  }

  if (patch.sizes !== undefined) {
    next.sizes = [...new Set(patch.sizes.filter(Boolean))];
    next.dressSize = next.sizes.length === 1 ? next.sizes[0] : '';
  } else if (patch.dressSize !== undefined) {
    next.sizes = patch.dressSize ? [patch.dressSize] : [];
  }

  if (patch.subcategories !== undefined) {
    next.subcategories = [...new Set(patch.subcategories.filter(Boolean))];
    next.dressType = next.subcategories.length === 1 ? next.subcategories[0] : '';
  } else if (patch.dressType !== undefined) {
    next.subcategories = patch.dressType ? [patch.dressType] : [];
  }

  if (!next.departments.includes('kids') && next.department !== 'kids') {
    next.demographic = '';
  }
  return next;
}

function loadInitialFilters() {
  let saved = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    // ignore storage errors
  }

  const fromUrl = {};
  try {
    const params = new URLSearchParams(window.location.search);
    for (const k of SCALAR_URL_KEYS) {
      const val = params.get(k);
      if (val !== null && val !== '') fromUrl[k] = val;
    }
    if (params.get('departments')) fromUrl.departments = parseCsvList(params.get('departments'));
    if (params.get('categoryIds')) fromUrl.categoryIds = parseCsvList(params.get('categoryIds'));
    if (params.get('colors')) fromUrl.colors = parseCsvList(params.get('colors'));
    if (params.get('sizes')) fromUrl.sizes = parseCsvList(params.get('sizes'));
    if (params.get('zoneIds')) fromUrl.zoneIds = parseCsvList(params.get('zoneIds'));
    if (params.get('readerIds')) fromUrl.readerIds = parseCsvList(params.get('readerIds'));
  } catch {
    // ignore URL errors
  }

  return normalizeMultiSync({ ...DEFAULT_FILTERS, ...saved, ...fromUrl }, { ...saved, ...fromUrl });
}

function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function buildApiFilterParams(filters, crossFilter = EMPTY_CROSS_FILTER) {
  const out = {
    datePreset: filters.datePreset,
    startDate: filters.startDate,
    endDate: filters.endDate,
    storeId: filters.storeId,
    demographic: filters.demographic,
    deviceType: filters.deviceType !== 'all' ? filters.deviceType : '',
    eventType: filters.eventType !== 'all' ? filters.eventType : '',
    dataSource: filters.dataSource,
    department: filters.department,
    departments: filters.departments?.length ? filters.departments.join(',') : '',
    categoryId: filters.categoryId,
    categoryIds: filters.categoryIds?.length ? filters.categoryIds.join(',') : '',
    dressType: filters.dressType,
    subcategories: filters.subcategories?.length ? filters.subcategories.join(',') : '',
    dressSize: filters.dressSize,
    sizes: filters.sizes?.length ? filters.sizes.join(',') : '',
    dressColor: filters.dressColor,
    colors: filters.colors?.length ? filters.colors.join(',') : '',
    zoneId: filters.zoneId,
    zoneIds: filters.zoneIds?.length ? filters.zoneIds.join(',') : '',
    readerId: filters.readerId,
    readerIds: filters.readerIds?.length ? filters.readerIds.join(',') : '',
  };

  // Apply transient cross-filter override strictly when in filter mode
  if (crossFilter?.dimension && crossFilter.values?.length > 0 && crossFilter.mode === 'filter') {
    const joined = crossFilter.values.join(',');
    if (crossFilter.dimension === 'department') {
      out.departments = joined;
      out.department = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'categoryId') {
      out.categoryIds = joined;
      out.categoryId = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'color') {
      out.colors = joined;
      out.dressColor = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'size') {
      out.sizes = joined;
      out.dressSize = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'zoneId') {
      out.zoneIds = joined;
      out.zoneId = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'readerId') {
      out.readerIds = joined;
      out.readerId = crossFilter.values.length === 1 ? crossFilter.values[0] : '';
    } else if (crossFilter.dimension === 'productId') {
      out.productId = crossFilter.values[0];
    }
  }
  return out;
}

export function FilterProvider({ children }) {
  const { user } = useAuth();
  const [filters, setFilters] = useState(loadInitialFilters);
  const [crossFilter, setCrossFilter] = useState(EMPTY_CROSS_FILTER);
  const [bookmarks, setBookmarks] = useState(loadBookmarks);
  const [applicableFilters, setApplicableFilters] = useState(null);

  const [catalog, setCatalog] = useState({
    stores: [],
    zones: [],
    readers: [],
    categories: [],
    dressTypes: [],
    dressSizes: [],
    dressColors: [],
    brands: [],
  });

  const refreshCatalog = useCallback(async () => {
    if (!user) return;
    try {
      const [storesRes, zonesRes, attrsRes, readersRes] = await Promise.all([
        apiRequest('/api/catalog/stores').catch(() => ({ items: [] })),
        apiRequest('/api/catalog/zones').catch(() => ({ items: [] })),
        apiRequest('/api/catalog/attributes').catch(() => ({ categories: [], types: [], sizes: [], colors: [], brands: [] })),
        apiRequest('/api/rfid/readers').catch(() => ({ items: [] })),
      ]);
      setCatalog({
        stores: storesRes.items || [],
        zones: zonesRes.items || [],
        readers: readersRes.items || [],
        categories: attrsRes.categories || [],
        dressTypes: attrsRes.subcategories || attrsRes.types || [],
        dressSizes: attrsRes.sizes || [],
        dressColors: attrsRes.colors || [],
        brands: attrsRes.brands || [],
      });
    } catch {
      // ignore metadata load failures
    }
  }, [user]);

  useEffect(() => {
    refreshCatalog();
  }, [refreshCatalog]);

  // Keep active filters synced in URL query string and localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          datePreset: filters.datePreset,
          department: filters.department,
          departments: filters.departments,
          dataSource: filters.dataSource,
        })
      );

      const url = new URL(window.location.href);
      for (const k of SCALAR_URL_KEYS) {
        const val = filters[k];
        if (val && val !== DEFAULT_FILTERS[k]) {
          url.searchParams.set(k, val);
        } else {
          url.searchParams.delete(k);
        }
      }
      const multiMap = {
        departments: filters.departments,
        categoryIds: filters.categoryIds,
        colors: filters.colors,
        sizes: filters.sizes,
        zoneIds: filters.zoneIds,
        readerIds: filters.readerIds,
      };
      for (const [k, arr] of Object.entries(multiMap)) {
        if (arr && arr.length > 1) url.searchParams.set(k, arr.join(','));
        else url.searchParams.delete(k);
      }
      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore URL/storage sync issues
    }
  }, [filters]);

  const updateFilter = useCallback((patch) => {
    setFilters((prev) => {
      const next = normalizeMultiSync({ ...prev, ...patch }, patch);
      if (patch.department !== undefined && patch.department !== prev.department) {
        next.categoryId = '';
        next.categoryIds = [];
        next.dressType = '';
        next.subcategories = [];
      }
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setFilters({ ...DEFAULT_FILTERS });
    setCrossFilter(EMPTY_CROSS_FILTER);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Cross-filtering & cross-highlighting
  const toggleCrossFilter = useCallback(({ dimension, value, label = '', sourceChart = '', multiSelect = false }) => {
    if (!dimension || value === undefined || value === null || value === '') return;
    const strVal = String(value);
    const strLabel = label || strVal;

    setCrossFilter((prev) => {
      if (multiSelect && prev.dimension === dimension) {
        const exists = prev.values.includes(strVal);
        const nextValues = exists ? prev.values.filter((v) => v !== strVal) : [...prev.values, strVal];
        const nextLabels = exists
          ? prev.labels.filter((_, i) => prev.values[i] !== strVal)
          : [...prev.labels, strLabel];
        if (nextValues.length === 0) return EMPTY_CROSS_FILTER;
        return { ...prev, values: nextValues, labels: nextLabels, sourceChart: sourceChart || prev.sourceChart };
      }

      if (prev.dimension === dimension && prev.values.length === 1 && prev.values[0] === strVal) {
        return EMPTY_CROSS_FILTER;
      }

      return {
        dimension,
        values: [strVal],
        labels: [strLabel],
        sourceChart,
        mode: prev.mode || 'filter',
        drillStack: prev.drillStack || [],
      };
    });
  }, []);

  const setCrossFilterMode = useCallback((mode) => {
    setCrossFilter((prev) => ({ ...prev, mode: mode === 'highlight' ? 'highlight' : 'filter' }));
  }, []);

  const clearCrossFilter = useCallback(() => {
    setCrossFilter((prev) => ({ ...EMPTY_CROSS_FILTER, mode: prev.mode }));
  }, []);

  const drillDown = useCallback((step) => {
    setCrossFilter((prev) => ({
      dimension: step.dimension,
      values: [String(step.value)],
      labels: [step.label || String(step.value)],
      sourceChart: step.sourceChart || 'drill',
      mode: prev.mode || 'filter',
      drillStack: [...(prev.drillStack || []), { dimension: step.dimension, value: String(step.value), label: step.label || String(step.value) }],
    }));
  }, []);

  const drillUp = useCallback(() => {
    setCrossFilter((prev) => {
      const stack = [...(prev.drillStack || [])];
      if (stack.length <= 1) return EMPTY_CROSS_FILTER;
      stack.pop();
      const top = stack[stack.length - 1];
      return {
        dimension: top.dimension,
        values: [top.value],
        labels: [top.label],
        sourceChart: 'drill',
        mode: prev.mode || 'filter',
        drillStack: stack,
      };
    });
  }, []);

  // Bookmarks CRUD (explicit user save/restore/rename/delete)
  const persistBookmarks = (next) => {
    setBookmarks(next);
    try {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const saveBookmark = useCallback((name, route = '') => {
    const cleanName = String(name || '').trim() || `Saved View ${bookmarks.length + 1}`;
    const entry = {
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      route: route || window.location.pathname,
      filters: { ...filters },
      crossFilter: crossFilter.dimension ? { ...crossFilter } : null,
      createdAt: new Date().toISOString(),
    };
    persistBookmarks([entry, ...bookmarks]);
    return entry;
  }, [bookmarks, filters, crossFilter]);

  const restoreBookmark = useCallback((id) => {
    const found = bookmarks.find((b) => b.id === id);
    if (!found) return null;
    setFilters(normalizeMultiSync({ ...DEFAULT_FILTERS, ...found.filters }, found.filters || {}));
    setCrossFilter(found.crossFilter ? { ...EMPTY_CROSS_FILTER, ...found.crossFilter } : EMPTY_CROSS_FILTER);
    return found;
  }, [bookmarks]);

  const renameBookmark = useCallback((id, nextName) => {
    const clean = String(nextName || '').trim();
    if (!clean) return;
    persistBookmarks(bookmarks.map((b) => (b.id === id ? { ...b, name: clean } : b)));
  }, [bookmarks]);

  const deleteBookmark = useCallback((id) => {
    persistBookmarks(bookmarks.filter((b) => b.id !== id));
  }, [bookmarks]);

  const effectiveFilters = useMemo(
    () => buildApiFilterParams(filters, crossFilter),
    [filters, crossFilter]
  );

  return (
    <FilterContext.Provider
      value={{
        filters,
        effectiveFilters,
        crossFilter,
        applicableFilters,
        setApplicableFilters,
        updateFilter,
        resetFilters,
        toggleCrossFilter,
        setCrossFilterMode,
        clearCrossFilter,
        drillDown,
        drillUp,
        bookmarks,
        saveBookmark,
        restoreBookmark,
        renameBookmark,
        deleteBookmark,
        catalog,
        refreshCatalog,
        DEFAULT_FILTERS,
      }}
    >
      {children}
    </FilterContext.Provider>
  );
}

export function useFilters() {
  const ctx = useContext(FilterContext);
  if (!ctx) throw new Error('useFilters must be used inside FilterProvider');
  return ctx;
}
