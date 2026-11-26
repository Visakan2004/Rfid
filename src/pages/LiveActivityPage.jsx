import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Pause, Play, Radio, RefreshCw, Shirt, WifiOff, Zap } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';

export default function LiveActivityPage() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [liveMode, setLiveMode] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [simBusy, setSimBusy] = useState(false);
  const liveRef = useRef(liveMode);
  liveRef.current = liveMode;

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await apiRequest('/api/rfid/live-snapshot');
      setSnapshot(res);
      setLastUpdated(new Date().toISOString());
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);
    ws.onmessage = (msg) => {
      if (!liveRef.current) return;
      try {
        const parsed = JSON.parse(msg.data);
        if (parsed.type === 'rfid:event' && parsed.payload?.event) {
          setSnapshot((prev) =>
            prev ? { ...prev, recentEvents: [parsed.payload.event, ...prev.recentEvents].slice(0, 25) } : prev
          );
          setLastUpdated(new Date().toISOString());
        } else if (parsed.type === 'rfid:reader_status') {
          loadSnapshot();
        }
      } catch {
        // ignore parse errors
      }
    };
    return () => ws.close();
  }, [loadSnapshot]);

  useEffect(() => {
    if (!liveMode) return;
    const t = setInterval(loadSnapshot, 15000);
    return () => clearInterval(t);
  }, [liveMode, loadSnapshot]);

  async function triggerSimulation() {
    setSimBusy(true);
    try {
      const res = await apiRequest('/api/rfid/simulate', { method: 'POST', body: { count: 5 } });
      toast.success('Simulated fashion events emitted', `${res.processed} processed into interaction sessions.`);
      await loadSnapshot();
    } catch (err) {
      toast.error('Simulation failed', err.message);
    } finally {
      setSimBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <SectionTabs section="overview" />
      <PageHeader
        title="Live Boutique Activity"
        subtitle="Real-time stream of Men's & Women's fashion RFID tag reads, reader heartbeats, and session updates."
        badge={
          <StatusBadge
            status={wsConnected ? 'online' : 'warning'}
            label={wsConnected ? 'WebSocket Connected' : 'Polling Mode'}
          />
        }
        actions={
          <>
            <span className="text-[12px] text-[#64748B] mr-1">
              Updated: {lastUpdated ? `${lastUpdated.slice(11, 19)} UTC` : '-'}
            </span>
            <Button
              variant={liveMode ? 'tertiary' : 'secondary'}
              icon={liveMode ? Pause : Play}
              onClick={() => setLiveMode((v) => !v)}
            >
              {liveMode ? 'Pause Stream' : 'Resume Stream'}
            </Button>
            <Button variant="secondary" icon={RefreshCw} onClick={loadSnapshot}>
              Refresh
            </Button>
            {hasPermission('rfid.ingest') && (
              <Button variant="primary" icon={Zap} loading={simBusy} onClick={triggerSimulation}>
                Emit 5 Simulated Fashion Events
              </Button>
            )}
          </>
        }
      />

      {loading && <LoadingState message="Connecting to live boutique telemetry..." />}
      {!loading && error && !snapshot && <ErrorState message={error} onRetry={loadSnapshot} />}

      {!loading && snapshot && (
        <div className="space-y-6">
          {!snapshot.hasLiveHardware && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-3 flex items-center gap-2.5 text-[13px] text-[#172033]">
              <WifiOff className="w-4 h-4 text-[#D97706] shrink-0" />
              <span>
                No physical live RFID readers are currently marked active. Stream displays simulated or API-ingested fashion telemetry.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2" title="Boutique Reader Fleet" subtitle="Live connection state and zone coverage">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {snapshot.readers.map((r) => (
                  <div key={r.id} className="p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#BFDBFE] hover:bg-[#EFF6FF]/40 transition-colors flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold font-mono text-[#172033]">{r.reader_code}</span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#64748B]">
                          {r.is_live_hardware ? 'Live' : 'Sim'}
                        </span>
                      </div>
                      <p className="text-[13px] font-medium text-[#172033] truncate mt-0.5">{r.name}</p>
                      <p className="text-[12px] text-[#64748B] truncate">
                        {r.store_name} • {r.zone_name || 'Unassigned'}
                      </p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                ))}
              </div>
            </Card>

            <Card title="24-Hour Zone Activity" subtitle="Dress sessions per boutique zone">
              <div className="divide-y divide-[#F1F5F9]">
                {snapshot.zoneActivity.map((z) => (
                  <div key={z.id} className="py-2.5 flex items-center justify-between text-[13px]">
                    <span className="font-medium text-[#172033]">{z.name}</span>
                    <span className="font-semibold text-[#2563EB] tabular-nums">{z.recent_sessions} sessions</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Card title="Latest Dress RFID Reads" subtitle="Raw reads entering ingestion pipeline">
              {!snapshot.recentEvents?.length ? (
                <EmptyState title="No events recorded" description="Emit simulated dress events or POST to /api/rfid/ingest." />
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {snapshot.recentEvents.map((ev) => (
                    <div key={ev.id} className="p-3 rounded-xl border border-[#F1F5F9] hover:bg-[#EFF6FF]/60 hover:border-[#DBEAFE] transition-colors flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {ev.product_image_url ? (
                          <img src={ev.product_image_url} alt={ev.product_name || 'Dress'} className="w-10 h-10 rounded-lg object-cover border border-[#E2E8F0] bg-white shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                            <Radio className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-[#172033] truncate">{ev.product_name || 'Unmapped Tag'}</span>
                            {ev.is_simulated === 1 && (
                              <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] font-medium">Simulated</span>
                            )}
                          </div>
                          <p className="text-[12px] text-[#64748B] mt-0.5 font-mono truncate">
                            {ev.tag_epc} • {ev.reader_code} • {ev.rssi ?? '-'} dBm
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <StatusBadge status={ev.status} />
                        <div className="text-[11px] text-[#94A3B8] mt-1">{ev.event_timestamp?.slice(11, 19)} UTC</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Recent Dress Interaction Sessions" subtitle="Grouped and classified dress pickups">
              {!snapshot.recentSessions?.length ? (
                <EmptyState title="No recent dress sessions" />
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {snapshot.recentSessions.map((s) => (
                    <div key={s.id} className="p-3 rounded-xl border border-[#F1F5F9] hover:bg-[#EFF6FF]/60 hover:border-[#DBEAFE] transition-colors flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {s.product_image_url ? (
                          <img src={s.product_image_url} alt={s.product_name || 'Dress'} className="w-10 h-10 rounded-lg object-cover border border-[#E2E8F0] bg-white shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                            <Shirt className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-[#172033] truncate">{s.product_name || 'Unknown Dress'}</span>
                          </div>
                          <p className="text-[12px] text-[#64748B] mt-0.5 truncate">
                            {s.session_code} • {s.zone_name} • {s.detection_count} reads
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <StatusBadge status={s.classification} label={`${s.duration_sec}s (${s.classification})`} />
                        <div className="text-[11px] text-[#94A3B8] mt-1">{s.last_detected_at?.slice(11, 19)} UTC</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
