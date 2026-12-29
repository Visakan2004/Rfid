export const HEARTBEAT_TIMEOUT_MS = 10000;

/**
 * Pure heartbeat offline watchdog controller used by RfidScanModal.
 * Tracks live ESP32 + RC522 heartbeat freshness, triggers Offline on timeout,
 * recovers to Online on the next valid heartbeat, and cleans up timers/subscriptions.
 */
export function createHeartbeatWatchdog({
  subscribe,
  onStatusChange,
  timeoutMs = HEARTBEAT_TIMEOUT_MS,
  checkIntervalMs = 1000,
}) {
  let lastHeartbeatAtMs = null;
  let currentOnline = null;
  let disposed = false;

  const emitStatus = (nextOnline) => {
    if (disposed || currentOnline === nextOnline) return;
    currentOnline = nextOnline;
    onStatusChange(nextOnline, lastHeartbeatAtMs);
  };

  const evaluate = () => {
    if (disposed) return;
    if (lastHeartbeatAtMs === null) {
      if (currentOnline === true) emitStatus(false);
      return;
    }
    const elapsed = Date.now() - lastHeartbeatAtMs;
    if (elapsed >= timeoutMs) {
      emitStatus(false);
    } else {
      emitStatus(true);
    }
  };

  const handleHeartbeat = (msg) => {
    if (disposed) return;
    const hb = msg?.payload || msg;
    if (!hb) return;
    if (hb.rc522Connected === false) {
      lastHeartbeatAtMs = null;
      emitStatus(false);
      return;
    }
    lastHeartbeatAtMs = Date.now();
    emitStatus(true);
  };

  const seedFromLiveFeed = (device) => {
    if (disposed) return;
    const lastHbMs = device?.lastHeartbeatAt ? new Date(device.lastHeartbeatAt).getTime() : NaN;
    const isFresh = Boolean(device?.heartbeatActive) && Number.isFinite(lastHbMs) && (Date.now() - lastHbMs < timeoutMs);
    if (isFresh && device?.rc522Connected !== false) {
      lastHeartbeatAtMs = lastHbMs;
      emitStatus(true);
    } else {
      lastHeartbeatAtMs = null;
      emitStatus(false);
    }
  };

  const unsubscribe = typeof subscribe === 'function'
    ? subscribe('hardware_uid_heartbeat', handleHeartbeat)
    : () => {};

  const timer = setInterval(evaluate, checkIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    handleHeartbeat,
    seedFromLiveFeed,
    evaluate,
    getLastHeartbeatAtMs: () => lastHeartbeatAtMs,
    destroy() {
      disposed = true;
      clearInterval(timer);
      unsubscribe?.();
    },
  };
}
