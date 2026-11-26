import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../api/client.js';
import { useAuth } from './AuthContext.jsx';

const FilterContext = createContext(null);
const STORAGE_KEY = 'retailpulse_fashion_filters_v3';

const DEFAULT_FILTERS = {
  datePreset: '30d',
  startDate: '',
  endDate: '',
  storeId: '',
  zoneId: '',
  department: '',
  categoryId: '',
  dressType: '',
  dressSize: '',
  dressColor: '',
  readerId: '',
  dataSource: 'all',
};

const URL_KEYS = [
  'datePreset', 'startDate', 'endDate', 'storeId', 'zoneId',
  'department', 'categoryId', 'dressType', 'dressSize', 'dressColor',
  'readerId', 'dataSource',
];

function loadInitialFilters() {
  let saved = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    // ignore storage read error
  }

  const fromUrl = {};
  try {
    const params = new URLSearchParams(window.location.search);
    for (const k of URL_KEYS) {
      const val = params.get(k);
      if (val !== null && val !== '') fromUrl[k] = val;
    }
  } catch {
    // ignore URL parse error
  }

  return {
    ...DEFAULT_FILTERS,
    ...saved,
    ...fromUrl,
  };
}

export function FilterProvider({ children }) {
  const { user } = useAuth();
  const [filters, setFilters] = useState(loadInitialFilters);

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

  const refreshCatalog = async () => {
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
  };

  useEffect(() => {
    refreshCatalog();
  }, [user]);

  // Keep active filters synced in URL query string and saved preferences
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          datePreset: filters.datePreset,
          storeId: filters.storeId,
          department: filters.department,
          dataSource: filters.dataSource,
        })
      );

      const url = new URL(window.location.href);
      for (const k of URL_KEYS) {
        const val = filters[k];
        if (val && val !== DEFAULT_FILTERS[k]) {
          url.searchParams.set(k, val);
        } else {
          url.searchParams.delete(k);
        }
      }
      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore URL/storage sync issues
    }
  }, [filters]);

  const updateFilter = (patch) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      if (patch.storeId !== undefined && patch.storeId !== prev.storeId) {
        next.zoneId = '';
        next.readerId = '';
      }
      if (patch.department !== undefined && patch.department !== prev.department) {
        next.categoryId = '';
        next.dressType = '';
      }
      return next;
    });
  };

  const resetFilters = () => {
    setFilters({ ...DEFAULT_FILTERS });
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <FilterContext.Provider value={{ filters, updateFilter, resetFilters, catalog, refreshCatalog, DEFAULT_FILTERS }}>
      {children}
    </FilterContext.Provider>
  );
}

export function useFilters() {
  const ctx = useContext(FilterContext);
  if (!ctx) throw new Error('useFilters must be used inside FilterProvider');
  return ctx;
}
