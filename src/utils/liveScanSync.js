/**
 * Pure helpers for stale-response protection and filter-consistent
 * optimistic Top Five ranking updates on hardware_uid_scan WebSocket events.
 */

export function createLatestRequestGuard() {
  let latestSeq = 0;
  return {
    next() {
      latestSeq += 1;
      return latestSeq;
    },
    isCurrent(seq) {
      return seq === latestSeq;
    },
  };
}

function hasList(arr) {
  return Array.isArray(arr) && arr.length > 0;
}

export function canOptimisticallyApplyScan(scan, filters = {}) {
  if (!scan?.sessionRecorded || !scan?.productId) return false;
  if (filters.dataSource === 'simulated') return false;

  // Exclude historical-only or bounded custom date windows where "now" may be out of range
  if (['yesterday', 'previous_month', 'custom'].includes(filters.datePreset)) {
    return false;
  }

  // If any narrowing filter is active that the WS payload cannot guarantee, skip optimistic bump
  // and let the authoritative filtered API refresh determine eligibility.
  if (
    filters.storeId ||
    filters.zoneId ||
    hasList(filters.zoneIds) ||
    filters.readerId ||
    hasList(filters.readerIds) ||
    filters.categoryId ||
    hasList(filters.categoryIds) ||
    filters.dressType ||
    hasList(filters.subcategories) ||
    filters.dressSize ||
    hasList(filters.sizes) ||
    filters.dressColor ||
    hasList(filters.colors) ||
    filters.demographic ||
    (filters.deviceType && filters.deviceType !== 'all') ||
    (filters.eventType && filters.eventType !== 'all')
  ) {
    return false;
  }

  if (filters.productId && Number(filters.productId) !== Number(scan.productId)) {
    return false;
  }

  const depts = hasList(filters.departments)
    ? filters.departments
    : filters.department
      ? [filters.department]
      : [];
  if (depts.length > 0) {
    if (!scan.department) return false;
    const expanded = new Set();
    for (const d of depts) {
      if (d === 'kids') {
        expanded.add('boys');
        expanded.add('girls');
        expanded.add('baby');
        expanded.add('kids');
      } else {
        expanded.add(String(d).toLowerCase());
      }
    }
    if (!expanded.has(String(scan.department).toLowerCase())) {
      return false;
    }
  }

  return true;
}

export function applyOptimisticRankingUpdate(prevData, scan, seenScanKeys = null) {
  const list = prevData?.charts?.productRanking;
  if (!Array.isArray(list) || !scan?.productId) return prevData;

  const dedupKey = scan.requestId || (scan.id !== undefined && scan.id !== null ? `id:${scan.id}` : null);
  if (dedupKey && seenScanKeys) {
    if (seenScanKeys.has(dedupKey)) return prevData;
    seenScanKeys.add(dedupKey);
    if (seenScanKeys.size > 200) {
      const oldest = seenScanKeys.values().next().value;
      seenScanKeys.delete(oldest);
    }
  }

  const pid = Number(scan.productId);
  const found = list.some((p) => Number(p.id) === pid);
  const nextList = (
    found
      ? list.map((p) => (Number(p.id) === pid ? { ...p, sessions: Number(p.sessions || 0) + 1 } : p))
      : [
          ...list,
          {
            id: pid,
            name: scan.productName || 'Tagged Garment',
            sku: scan.sku || '',
            department: scan.department || 'women',
            sessions: 1,
            avg_duration_sec: 0,
          },
        ]
  )
    .sort(
      (a, b) =>
        Number(b.sessions || 0) - Number(a.sessions || 0) ||
        Number(b.avg_duration_sec || 0) - Number(a.avg_duration_sec || 0) ||
        String(a.name || '').localeCompare(String(b.name || '')) ||
        Number(a.id || 0) - Number(b.id || 0)
    )
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  return {
    ...prevData,
    charts: {
      ...prevData.charts,
      productRanking: nextList,
    },
  };
}
