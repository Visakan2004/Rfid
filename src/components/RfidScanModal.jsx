import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Radio, RefreshCw, Shirt, X } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import { DEPARTMENT_LABELS, formatInrPrice, getColourSwatch } from '../utils/catalogueTaxonomy.js';
import { createHeartbeatWatchdog, HEARTBEAT_TIMEOUT_MS } from '../utils/heartbeatWatchdog.js';
import { Button, Modal, StatusBadge } from './ui.jsx';

export default function RfidScanModal({
  open,
  mode = 'identify', // 'register' | 'identify'
  intent = null,
  targetProduct = null,
  onClose,
  onRegistered,
  onViewProduct,
  onRetryScan,
}) {
  const { subscribe } = useWebSocket();
  const [scanState, setScanState] = useState('SCANNING'); // 'SCANNING' | 'CONFIRMATION_PENDING' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED' | 'ERROR'
  const [uid, setUid] = useState('');
  const [matchedProduct, setMatchedProduct] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [confirming, setConfirming] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(null); // null = checking, true = Online, false = Offline
  const onRegisteredRef = useRef(onRegistered);
  const targetProductRef = useRef(targetProduct);

  useEffect(() => {
    onRegisteredRef.current = onRegistered;
  }, [onRegistered]);

  useEffect(() => {
    targetProductRef.current = targetProduct;
  }, [targetProduct]);

  useEffect(() => {
    if (!open) return undefined;
    setScanState('SCANNING');
    setUid('');
    setMatchedProduct(null);
    setErrorMessage('');
    setConfirming(false);
    setDeviceOnline(null);
    if (intent?.expiresAt) {
      const diff = Math.max(1, Math.ceil((new Date(intent.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    } else {
      setSecondsLeft(60);
    }

    let cancelled = false;
    const watchdog = createHeartbeatWatchdog({
      subscribe,
      timeoutMs: HEARTBEAT_TIMEOUT_MS,
      onStatusChange: (isOnline) => {
        if (!cancelled) setDeviceOnline(isOnline);
      },
    });

    apiRequest('/api/rfid/hardware/live-feed?limit=1')
      .then((feed) => {
        if (!cancelled) {
          watchdog.seedFromLiveFeed(feed?.device);
        }
      })
      .catch(() => {
        if (!cancelled) setDeviceOnline(false);
      });

    return () => {
      cancelled = true;
      watchdog.destroy();
    };
  }, [open, intent?.intentId, mode, subscribe]);

  // Countdown timer while waiting for ESP32 tap
  useEffect(() => {
    if (!open || scanState !== 'SCANNING' || !intent?.expiresAt) return undefined;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((new Date(intent.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        setScanState('EXPIRED');
        setErrorMessage('RFID scan timed out.');
      }
    }, 500);
    return () => clearInterval(timer);
  }, [open, scanState, intent?.expiresAt]);

  // Listen to targeted WebSocket events for this dashboard session
  useEffect(() => {
    if (!open) return undefined;

    const unsubDetected = subscribe('hardware_uid_detected', (msg) => {
      const payload = msg?.payload || msg;
      if (intent?.intentId && payload?.intentId && payload.intentId !== intent.intentId) return;
      setUid(payload?.uid || '');
      setMatchedProduct(payload?.product || targetProductRef.current || null);
      setScanState('CONFIRMATION_PENDING');
    });

    const unsubReg = subscribe('hardware_uid_registered', (msg) => {
      const payload = msg?.payload || msg;
      if (intent?.intentId && payload?.intentId && payload.intentId !== intent.intentId) return;
      setUid(payload?.uid || '');
      setMatchedProduct(payload?.product || targetProductRef.current || null);
      setScanState('COMPLETED');
      onRegisteredRef.current?.(payload);
    });

    const unsubId = subscribe('hardware_uid_identified', (msg) => {
      const payload = msg?.payload || msg;
      if (intent?.intentId && payload?.intentId && payload.intentId !== intent.intentId) return;
      setUid(payload?.uid || '');
      setMatchedProduct(payload?.product || null);
      setScanState('COMPLETED');
    });

    const unsubNotFound = subscribe('hardware_uid_not_found', (msg) => {
      const payload = msg?.payload || msg;
      if (intent?.intentId && payload?.intentId && payload.intentId !== intent.intentId) return;
      setUid(payload?.uid || '');
      setErrorMessage(payload?.message || 'No product registered to this RFID tag.');
      setScanState('ERROR');
    });

    const unsubErr = subscribe('hardware_uid_scan_error', (msg) => {
      const payload = msg?.payload || msg;
      if (intent?.intentId && payload?.intentId && payload.intentId !== intent.intentId) return;
      setUid(payload?.uid || '');
      setErrorMessage(payload?.message || 'RFID tag scan failed.');
      setScanState('ERROR');
    });

    return () => {
      unsubDetected();
      unsubReg();
      unsubId();
      unsubNotFound();
      unsubErr();
    };
  }, [open, intent?.intentId, subscribe]);

  // Resilient HTTP fallback polling in case WebSocket briefly reconnects
  useEffect(() => {
    if (!open || scanState !== 'SCANNING' || !intent?.intentId) return undefined;
    const poll = setInterval(async () => {
      try {
        const res = await apiRequest('/api/rfid/hardware/scan-intent/active');
        const recent = res?.recentResult;
        if (!recent?.payload) return;
        if (recent.payload.intentId && recent.payload.intentId !== intent.intentId) return;
        if (recent.eventType === 'hardware_uid_detected') {
          setUid(recent.payload.uid || '');
          setMatchedProduct(recent.payload.product || targetProductRef.current || null);
          setScanState('CONFIRMATION_PENDING');
        } else if (recent.eventType === 'hardware_uid_registered') {
          setUid(recent.payload.uid || '');
          setMatchedProduct(recent.payload.product || targetProductRef.current || null);
          setScanState('COMPLETED');
          onRegisteredRef.current?.(recent.payload);
        } else if (recent.eventType === 'hardware_uid_identified') {
          setUid(recent.payload.uid || '');
          setMatchedProduct(recent.payload.product || null);
          setScanState('COMPLETED');
        } else if (recent.eventType === 'hardware_uid_not_found' || recent.eventType === 'hardware_uid_scan_error') {
          setUid(recent.payload.uid || '');
          setErrorMessage(recent.payload.message || 'RFID scan failed.');
          setScanState('ERROR');
        }
      } catch {
        // ignore transient polling error
      }
    }, 1500);
    return () => clearInterval(poll);
  }, [open, scanState, intent?.intentId]);

  async function handleConfirmAssignment() {
    if (!uid || !(targetProduct?.id || matchedProduct?.id)) return;
    setConfirming(true);
    setErrorMessage('');
    try {
      const res = await apiRequest('/api/rfid/hardware/assign-confirm', {
        method: 'POST',
        body: {
          intentId: intent?.intentId || null,
          productId: targetProduct?.id || matchedProduct?.id,
          uid,
        },
      });
      setMatchedProduct(res?.product || targetProduct || matchedProduct);
      setScanState('COMPLETED');
      onRegisteredRef.current?.(res);
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to confirm RFID assignment.');
      setScanState('ERROR');
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancel() {
    if ((scanState === 'SCANNING' || scanState === 'CONFIRMATION_PENDING') && intent?.intentId) {
      try {
        await apiRequest(`/api/rfid/hardware/scan-intent/${intent.intentId}`, { method: 'DELETE' });
      } catch {
        // ignore cancel failure
      }
    }
    if (scanState === 'CONFIRMATION_PENDING') {
      setScanState('CANCELLED');
      setErrorMessage('RFID assignment cancelled.');
      return;
    }
    onClose?.();
  }

  const scanPurposeLabel = mode === 'register' ? 'RFID Assignment Scan' : 'RFID Product Interaction Scan';

  const title =
    mode === 'register'
      ? 'Assign Hardware RFID Tag'
      : scanState === 'COMPLETED' && matchedProduct
        ? 'Identified Product Details'
        : 'Scan Hardware RFID Tag';

  const subtitle =
    mode === 'register'
      ? `Assign physical RC522 tag to "${targetProduct?.name || 'Product'}"`
      : scanState === 'COMPLETED'
        ? `Matched RC522 Tag UID ${uid}`
        : 'Tap a registered garment tag on the ESP32 + RC522 reader';

  const scanStateLabelMap = {
    SCANNING: 'Waiting for RFID tag',
    CONFIRMATION_PENDING: 'Confirmation pending',
    COMPLETED: mode === 'register' ? 'Assignment successful' : 'Interaction recorded',
    CANCELLED: 'Scan cancelled',
    EXPIRED: 'Scan expired',
    ERROR: errorMessage?.toLowerCase().includes('already') ? 'Duplicate UID' : 'Connection / scan error',
  };

  return (
    <Modal open={open} onClose={handleCancel} title={title} subtitle={subtitle} maxWidth="max-w-lg">
      {/* Hardware & Scan State Header */}
      <div className="mb-4 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#0F172A]">ESP32 + RC522</span>
          <StatusBadge
            status={deviceOnline === true ? 'online' : deviceOnline === false ? 'offline' : 'neutral'}
            label={deviceOnline === true ? 'Device Online' : deviceOnline === false ? 'Device Offline' : 'Checking...'}
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[#64748B]">{scanPurposeLabel}</span>
          <StatusBadge
            status={
              scanState === 'COMPLETED'
                ? 'online'
                : scanState === 'CONFIRMATION_PENDING'
                  ? 'warning'
                  : scanState === 'ERROR' || scanState === 'EXPIRED' || scanState === 'CANCELLED'
                    ? 'offline'
                    : 'info'
            }
            label={scanStateLabelMap[scanState] || scanState}
          />
        </div>
      </div>

      {scanState === 'SCANNING' && (
        <div className="py-5 flex flex-col items-center text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-[#EAF1FF] border border-[#BFDBFE] flex items-center justify-center relative">
            <Radio className="w-8 h-8 text-[#2864DC] animate-pulse" />
          </div>
          <div className="space-y-1">
            <p className="text-[14px] font-semibold text-[#172B4D]">
              Waiting for RFID tag...
            </p>
            <p className="text-[12.5px] text-[#64748B] max-w-sm">
              {deviceOnline === false
                ? 'Device offline. Ensure the ESP32 + RC522 reader is powered and connected to Wi-Fi.'
                : 'Hold the RFID tag near the RC522 reader. Scanning stops automatically once detected.'}
            </p>
          </div>
          {targetProduct && mode === 'register' && (
            <div className="w-full p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-left">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Selected Product</div>
              <div className="text-[13px] font-semibold text-[#172B4D] mt-0.5">{targetProduct.name}</div>
              <div className="text-[11.5px] text-[#64748B] font-mono">SKU: {targetProduct.sku}</div>
            </div>
          )}
          <div className="text-[12px] font-mono text-[#64748B]">
            Active scan session · {secondsLeft}s remaining
          </div>
          <div className="flex justify-end gap-2 w-full pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" icon={X} onClick={handleCancel}>
              Cancel Scanning
            </Button>
          </div>
        </div>
      )}

      {scanState === 'CONFIRMATION_PENDING' && mode === 'register' && (
        <div className="py-3 space-y-4">
          <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#2864DC] shrink-0 mt-0.5" />
            <div>
              <div className="text-[13.5px] font-semibold text-[#172B4D]">RFID tag detected.</div>
              <p className="text-[12px] text-[#475569] mt-0.5">
                Review the detected UID and product details below before confirming assignment.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Detected UID</span>
              <span className="font-mono font-bold text-[#172B4D] bg-white px-2.5 py-0.5 rounded border border-[#E2E8F0]">
                {uid}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Selected Product</span>
              <span className="font-semibold text-[#172B4D] text-right">
                {targetProduct?.name || matchedProduct?.name || 'Product'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Product SKU</span>
              <span className="font-mono text-[#475569]">
                {targetProduct?.sku || matchedProduct?.sku || '—'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" icon={X} onClick={handleCancel} disabled={confirming}>
              Cancel
            </Button>
            {onRetryScan && (
              <Button variant="secondary" icon={RefreshCw} onClick={onRetryScan} disabled={confirming}>
                Scan Again
              </Button>
            )}
            <Button icon={CheckCircle2} loading={confirming} onClick={handleConfirmAssignment}>
              Confirm Assignment
            </Button>
          </div>
        </div>
      )}

      {(scanState === 'ERROR' || scanState === 'EXPIRED' || scanState === 'CANCELLED') && (
        <div className="py-4 space-y-4">
          <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#DC4C4C] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-[13px] font-semibold text-[#991B1B]">
                {scanState === 'EXPIRED'
                  ? 'RFID scan timed out.'
                  : scanState === 'CANCELLED'
                    ? 'RFID assignment cancelled.'
                    : mode === 'register'
                      ? 'Tag Assignment Failed'
                      : 'Tag Not Recognized'}
              </div>
              <p className="text-[12.5px] text-[#7F1D1D]">{errorMessage}</p>
              {uid && <p className="text-[11.5px] font-mono text-[#991B1B]">Scanned UID: {uid}</p>}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            {onRetryScan && (
              <Button icon={RefreshCw} onClick={onRetryScan}>
                Scan Again
              </Button>
            )}
          </div>
        </div>
      )}

      {scanState === 'COMPLETED' && mode === 'register' && (
        <div className="py-4 space-y-4">
          <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#15966A] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-[13.5px] font-semibold text-[#065F46]">Tag successfully assigned.</div>
              <p className="text-[12.5px] text-[#047857]">
                Assigned UID <span className="font-mono font-semibold">{uid}</span> to{' '}
                <span className="font-semibold">{matchedProduct?.name || targetProduct?.name}</span>.
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      )}

      {scanState === 'COMPLETED' && mode === 'identify' && matchedProduct && (
        <div className="space-y-4">
          <div className="flex items-start gap-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="w-20 h-24 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center overflow-hidden shrink-0">
              {matchedProduct.image_url ? (
                <img src={matchedProduct.image_url} alt={matchedProduct.name} className="w-full h-full object-contain" />
              ) : (
                <Shirt className="w-8 h-8 text-[#94A3B8]" />
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[#64748B]">{matchedProduct.sku}</span>
                <StatusBadge status="online" label={`UID: ${uid}`} />
              </div>
              <h4 className="text-[15px] font-semibold text-[#172B4D] leading-snug">{matchedProduct.name}</h4>
              <div className="text-[12px] text-[#475569]">
                {DEPARTMENT_LABELS[matchedProduct.department] || matchedProduct.department}
                {matchedProduct.category_name ? ` · ${matchedProduct.category_name}` : ''}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[12px]">
                <span className="font-semibold text-[#1E3A8A] text-[14px] tabular-nums">
                  {formatInrPrice(matchedProduct)}
                </span>
                {matchedProduct.size && (
                  <span className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] font-mono text-[11px]">
                    Size: {matchedProduct.size}
                  </span>
                )}
                {matchedProduct.color && (
                  <span className="inline-flex items-center gap-1.5 text-[#475569]">
                    <span
                      className="w-3 h-3 rounded-full border"
                      style={{
                        backgroundColor: getColourSwatch(matchedProduct.color).hex,
                        borderColor: getColourSwatch(matchedProduct.color).border || 'rgba(15,23,42,0.2)',
                      }}
                    />
                    {matchedProduct.color}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" icon={RefreshCw} onClick={onRetryScan}>
              Scan Another
            </Button>
            <div className="flex items-center gap-2">
              {onViewProduct && (
                <Button
                  variant="secondary"
                  icon={ExternalLink}
                  onClick={() => {
                    onClose?.();
                    onViewProduct(matchedProduct.id);
                  }}
                >
                  Full Details
                </Button>
              )}
              <Button onClick={onClose}>Close</Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
