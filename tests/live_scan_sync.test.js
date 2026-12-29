import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOptimisticRankingUpdate,
  canOptimisticallyApplyScan,
  createLatestRequestGuard,
} from '../src/utils/liveScanSync.js';
import { createHeartbeatWatchdog } from '../src/utils/heartbeatWatchdog.js';

describe('Phase 4: Live Scan Filter Consistency, Stale Response Guard & WS Cleanup', () => {
  it('ignores older dashboard responses arriving after newer responses', () => {
    const guard = createLatestRequestGuard();
    const seq1 = guard.next();
    const seq2 = guard.next();
    assert.equal(guard.isCurrent(seq1), false);
    assert.equal(guard.isCurrent(seq2), true);
  });

  it('excludes physical scans from optimistic updates when dataSource is simulated or narrowing filters mismatch', () => {
    const validScan = { sessionRecorded: true, productId: 10, department: 'women', requestId: 'req-1' };

    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', datePreset: '30d' }), true);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'live', datePreset: 'today' }), true);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'simulated', datePreset: '30d' }), false);

    // Date-window exclusions
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', datePreset: 'yesterday' }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', datePreset: 'previous_month' }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', datePreset: 'custom', startDate: '2026-12-01', endDate: '2026-12-02' }), false);

    // Department match vs mismatch
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', department: 'women' }), true);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', department: 'men' }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', departments: ['kids'] }), false);
    assert.equal(
      canOptimisticallyApplyScan({ ...validScan, department: 'boys' }, { dataSource: 'all', department: 'kids' }),
      true
    );

    // Product match vs mismatch
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', productId: 10 }), true);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', productId: 99 }), false);

    // Narrowing filters where WS payload cannot guarantee eligibility -> skip optimistic update
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', categoryId: 3 }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', storeId: 2 }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', dressColor: 'Navy' }), false);
    assert.equal(canOptimisticallyApplyScan(validScan, { dataSource: 'all', dressSize: 'M' }), false);
    assert.equal(canOptimisticallyApplyScan({ ...validScan, sessionRecorded: false }, { dataSource: 'all' }), false);
  });

  it('updates Top Five ranking exactly once per valid live scan and ignores duplicate requestIds', () => {
    const seen = new Set();
    const initial = {
      charts: {
        productRanking: [
          { id: 1, name: 'Product A', sku: 'A', department: 'women', sessions: 5, avg_duration_sec: 40, rank: 1 },
          { id: 2, name: 'Product B', sku: 'B', department: 'men', sessions: 5, avg_duration_sec: 60, rank: 2 },
        ],
      },
    };
    const scan = { sessionRecorded: true, productId: 2, department: 'men', requestId: 'esp32-req-42' };

    const after1 = applyOptimisticRankingUpdate(initial, scan, seen);
    assert.equal(after1.charts.productRanking[0].id, 2);
    assert.equal(after1.charts.productRanking[0].sessions, 6);
    assert.equal(after1.charts.productRanking[0].rank, 1);

    // Duplicate WS delivery with same requestId MUST NOT increment again
    const afterDup = applyOptimisticRankingUpdate(after1, scan, seen);
    assert.equal(afterDup.charts.productRanking[0].sessions, 6);
  });

  it('cleans up WebSocket subscriptions and ignores late events after destroy', () => {
    const handlers = new Set();
    let unsubCount = 0;
    const subscribe = (type, fn) => {
      handlers.add(fn);
      return () => {
        unsubCount += 1;
        handlers.delete(fn);
      };
    };

    const events = [];
    const wd = createHeartbeatWatchdog({
      subscribe,
      timeoutMs: 5000,
      checkIntervalMs: 5000,
      onStatusChange: (online) => events.push(online),
    });

    for (const fn of handlers) fn({ rc522Connected: true });
    assert.deepEqual(events, [true]);

    wd.destroy();
    assert.equal(unsubCount, 1);
    assert.equal(handlers.size, 0);
  });
});
