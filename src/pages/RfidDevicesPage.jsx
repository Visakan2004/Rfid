import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ChevronDown,
  Monitor,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonDashboard,
  StatusBadge,
} from '../components/ui.jsx';

function formatShortTime(ts) {
  if (!ts) return '—';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts).slice(0, 16).replace('T', ' ');
  return dt.toLocaleString('en-IN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function RfidDevicesPage() {
  const navigate = useNavigate();
  const { subscribe, status: wsStatus } = useWebSocket();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  const [hwFeed, setHwFeed] = useState(null);
  const [hwLoading, setHwLoading] = useState(true);
  const [hwError, setHwError] = useState('');

  const loadHardwareFeed = useCallback(async () => {
    setHwError('');
    try {
      const feed = await apiRequest('/api/rfid/hardware/live-feed?limit=20', { timeoutMs: 25000 });
      setHwFeed(feed);
    } catch (err) {
      setHwError(err?.message || 'Unable to load live hardware feed.');
    } finally {
      setHwLoading(false);
    }
  }, []);

  const loadOverview = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/rfid/devices/overview', { timeoutMs: 25000 });
      setData(res);
    } catch (err) {
      setError(err?.message || 'Unable to load RFID devices. Please retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadOverview(false);
    loadHardwareFeed();
  }, [loadOverview, loadHardwareFeed]);

  useEffect(() => {
    const unsub1 = subscribe('rfid:reader_status', () => loadOverview(true));
    const unsub2 = subscribe('rfid:event', () => loadOverview(true));
    const unsub3 = subscribe('hardware_uid_scan', (msg) => {
      const scan = msg?.payload || msg;
      if (!scan?.uid) return;
      setHwLoading(false);
      setHwError('');
      setHwFeed((prev) => {
        const prevScans = prev?.recentScans || [];
        const deduped = prevScans.filter((s) => !(s.id && scan.id && s.id === scan.id));
        const nextScans = [scan, ...deduped].slice(0, 20);
        const prevSum = prev?.summary || { totalScans: 0, registeredScans: 0, unregisteredScans: 0, assignedTagsCount: 0 };
        const isReg = Boolean(scan.isRegistered);
        const isUnreg = scan.resultStatus === 'not_found';
        return {
          device: {
            name: 'ESP32 + RC522',
            deviceId: scan.deviceId || prev?.device?.deviceId || 'ESP32-RC522-01',
            status: 'Online',
            isOnline: true,
            lastScanAt: scan.scannedAt,
            lastSuccessfulScanAt: isReg ? scan.scannedAt : prev?.device?.lastSuccessfulScanAt || null,
          },
          summary: {
            ...prevSum,
            totalScans: Number(prevSum.totalScans || 0) + 1,
            registeredScans: Number(prevSum.registeredScans || 0) + (isReg ? 1 : 0),
            unregisteredScans: Number(prevSum.unregisteredScans || 0) + (isUnreg ? 1 : 0),
          },
          recentScans: nextScans,
        };
      });
    });
    const unsub4 = subscribe('hardware_uid_heartbeat', (msg) => {
      const hb = msg?.payload || msg;
      if (!hb?.deviceId) return;
      setHwFeed((prev) => ({
        device: {
          name: 'ESP32 + RC522',
          deviceId: hb.deviceId,
          status: 'Online',
          isOnline: true,
          heartbeatActive: true,
          rc522Connected: Boolean(hb.rc522Connected),
          rssi: hb.rssi ?? prev?.device?.rssi ?? null,
          lastHeartbeatAt: hb.lastHeartbeatAt,
          lastScanAt: prev?.device?.lastScanAt || null,
          lastSuccessfulScanAt: prev?.device?.lastSuccessfulScanAt || null,
        },
        summary: prev?.summary || { totalScans: 0, registeredScans: 0, unregisteredScans: 0, assignedTagsCount: 0 },
        recentScans: prev?.recentScans || [],
      }));
    });
    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
    };
  }, [subscribe, loadOverview]);

  const metrics = data?.overviewMetrics || {};
  const zx = data?.devices?.zxOh || {};
  const sm = data?.devices?.smartMirror || {};
  const physicalReaders = data?.fleetHealth?.physicalReaders || [];
  const simulatedReaders = data?.fleetHealth?.simulatedReaders || [];
  const errorHistory = data?.fleetHealth?.errorHistory || [];
  const recentActivity = data?.recentActivity || [];

  const primaryDevices = [
    {
      id: 'zx-oh',
      path: '/rfid/zx-oh',
      name: 'Skanixa ZX-O',
      role: 'Garment Tracking Reader',
      purpose: 'Detects RFID-tagged clothing.',
      statusLabel: zx.isLiveHardware ? 'Connected' : 'Simulation Mode',
      statusType: zx.isLiveHardware ? 'online' : 'info',
      icon: Radio,
      image: '/images/devices/skanixa-zx-oh.jpg',
      zoneLabel: zx.assignedZoneLabel || 'Sales Floor, Fitting Room, Stockroom',
      stats: [
        { label: 'Detections', value: Number(zx.totalTagReads || metrics.garmentDetections || 0).toLocaleString() },
        { label: 'Unique Garments', value: Number(zx.uniqueEpcsDetected || 0).toLocaleString() },
      ],
    },
    {
      id: 'smart-mirror',
      path: '/rfid/smart-mirror',
      name: 'RFID Smart Mirror',
      role: 'Interactive Smart Mirror',
      purpose: 'Identifies garments and displays product information.',
      statusLabel: sm.isLiveHardware ? 'Connected' : 'Simulation Mode',
      statusType: sm.isLiveHardware ? 'online' : 'info',
      icon: Monitor,
      image: '/images/devices/rfid-smart-mirror.jpg',
      zoneLabel: sm.assignedFittingRoom || 'Z10 — Smart Mirror Zone',
      stats: [
        { label: 'Mirror Sessions', value: Number(sm.mirrorSessions || metrics.mirrorInteractions || 0).toLocaleString() },
        { label: 'Avg Duration', value: `${sm.avgDurationSec || metrics.mirrorAvgDurationSec || 0}s` },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="RFID Devices"
        subtitle="Manage garment tracking and smart mirror devices in your store."
        actions={
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={refreshing}
            onClick={() => {
              loadOverview(true);
              loadHardwareFeed();
            }}
          >
            Refresh
          </Button>
        }
      />

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadOverview(false)} />}
      {!loading && !error && !data && (
        <ErrorState message="RFID device overview is currently unavailable." onRetry={() => loadOverview(false)} />
      )}

      {!loading && !error && data && (
        <div className="space-y-6">
          {/* Primary Store Devices (Strictly Two Clean Cards) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {primaryDevices.map((dev) => {
              const Icon = dev.icon;
              return (
                <div
                  key={dev.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(dev.path)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(dev.path);
                    }
                  }}
                  className="group bg-white rounded-xl border border-[#E5EAF1] p-6 flex flex-col justify-between gap-5 cursor-pointer transition-all hover:border-[#2864DC] hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-[#2864DC]/25"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-24 h-24 rounded-xl bg-[#F6F8FC] border border-[#E5EAF1] flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                        <img
                          src={dev.image}
                          alt={dev.name}
                          className="w-full h-full object-contain rounded-lg"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#2864DC]">
                          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{dev.role}</span>
                        </div>
                        <h2 className="text-[18px] font-bold text-[#172B4D] mt-0.5 group-hover:text-[#2864DC] transition-colors">
                          {dev.name}
                        </h2>
                        <p className="text-[13px] text-[#718096] mt-1">
                          {dev.purpose}
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={dev.statusType} label={dev.statusLabel} />
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#F6F8FC] border border-[#E5EAF1] p-3.5">
                    {dev.stats.map((st) => (
                      <div key={st.label}>
                        <div className="text-[12px] text-[#718096]">{st.label}</div>
                        <div className="text-[18px] font-bold text-[#172B4D] tabular-nums mt-0.5">{st.value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="pt-3 border-t border-[#EEF2F7] flex items-center justify-between gap-3">
                    <span className="text-[12px] text-[#718096] truncate">
                      Coverage: <strong className="font-medium text-[#172B4D]">{dev.zoneLabel}</strong>
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      icon={ArrowRight}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(dev.path);
                      }}
                    >
                      Open Device
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Physical Hardware Readers (Displayed ONLY when real physical readers are configured) */}
          {physicalReaders.length > 0 && (
            <Card
              title="Connected Physical Readers"
              subtitle="Live hardware readers registered in your store"
              action={<StatusBadge status="online" label={`${physicalReaders.length} Hardware`} />}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Reader</th>
                      <th className="py-2 pr-3 font-semibold">Zone</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 font-semibold text-right">Last Read</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {physicalReaders.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-medium text-[#0F172A]">{r.name}</td>
                        <td className="py-2.5 pr-3 text-[#475569]">{r.zoneName}</td>
                        <td className="py-2.5 pr-3">
                          <StatusBadge status={r.status} label={r.status} />
                        </td>
                        <td className="py-2.5 text-right text-[#64748B]">
                          {formatShortTime(r.lastSuccessfulRead)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* LIVE RFID HARDWARE (Physical ESP32 + RC522 UID Feed — Separate from UHF EPC Analytics) */}
          <Card
            title="LIVE RFID HARDWARE"
            subtitle="Physical ESP32 + RC522 reader telemetry and recent tag scans"
            action={
              <StatusBadge
                status={hwFeed?.device?.isOnline ? 'online' : 'offline'}
                label={hwFeed?.device?.isOnline ? 'Online' : 'Offline'}
              />
            }
          >
            {hwLoading && (
              <div className="py-6 text-[13px] text-[#64748B]">Loading live RFID hardware status...</div>
            )}
            {!hwLoading && hwError && (
              <ErrorState message={hwError} onRetry={loadHardwareFeed} />
            )}
            {!hwLoading && !hwError && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F6F8FC] border border-[#E5EAF1] text-[#172B4D]">
                    <span className="text-[#718096]">Device:</span>
                    <strong>ESP32 + RC522</strong>
                  </span>
                  <StatusBadge
                    status={hwFeed?.device?.isOnline ? 'online' : 'offline'}
                    label={`ESP32 + RC522: ${hwFeed?.device?.isOnline ? 'Online' : 'Offline'}`}
                  />
                  <StatusBadge status="online" label="Backend API: Connected" />
                  <StatusBadge
                    status={wsStatus === 'connected' ? 'online' : 'warning'}
                    label={`WebSocket: ${wsStatus === 'connected' ? 'Live' : 'Disconnected'}`}
                  />
                  <StatusBadge status="online" label="Database Sync: Active" />
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-[#F6F8FC] border border-[#E5EAF1] p-3.5">
                    <div className="text-[12px] text-[#718096]">Last Successful Scan</div>
                    <div className="text-[14px] font-semibold text-[#172B4D] mt-1">
                      {formatShortTime(hwFeed?.device?.lastSuccessfulScanAt)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F6F8FC] border border-[#E5EAF1] p-3.5">
                    <div className="text-[12px] text-[#718096]">Total Hardware Scans</div>
                    <div className="text-[18px] font-bold text-[#172B4D] tabular-nums mt-0.5">
                      {Number(hwFeed?.summary?.totalScans || 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F6F8FC] border border-[#E5EAF1] p-3.5">
                    <div className="text-[12px] text-[#718096]">Registered Scans</div>
                    <div className="text-[18px] font-bold text-[#15966A] tabular-nums mt-0.5">
                      {Number(hwFeed?.summary?.registeredScans || 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F6F8FC] border border-[#E5EAF1] p-3.5">
                    <div className="text-[12px] text-[#718096]">Unregistered Scans</div>
                    <div className="text-[18px] font-bold text-[#D99020] tabular-nums mt-0.5">
                      {Number(hwFeed?.summary?.unregisteredScans || 0).toLocaleString()}
                    </div>
                  </div>
                </div>

                {(hwFeed?.recentScans || []).length === 0 ? (
                  <EmptyState
                    compact
                    title="No physical RFID scans recorded yet"
                    description="Tap an RFID card on the ESP32 + RC522 reader to see live scan activity here."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-y border-[#E2E8F0] text-[#475569]">
                          <th className="py-2.5 px-3 font-semibold">UID</th>
                          <th className="py-2.5 px-3 font-semibold">Product</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                          <th className="py-2.5 px-3 font-semibold">Device</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Scan Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {(hwFeed?.recentScans || []).map((scan, idx) => (
                          <tr key={scan.id || `${scan.uid}-${scan.scannedAt}-${idx}`} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="py-2.5 px-3 font-mono font-medium text-[#172B4D] whitespace-nowrap">
                              {scan.uid}
                            </td>
                            <td className="py-2.5 px-3 text-[#172B4D]">
                              {scan.productName ? (
                                <span>
                                  <span className="font-medium">{scan.productName}</span>
                                  {scan.sku && <span className="text-[#718096] ml-1.5 text-[11.5px]">({scan.sku})</span>}
                                </span>
                              ) : (
                                <span className="text-[#718096]">Unassigned tag</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <StatusBadge
                                status={scan.isRegistered ? 'online' : 'warning'}
                                label={scan.isRegistered ? 'Registered' : 'Unregistered'}
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[12px] text-[#475569] whitespace-nowrap">
                              {scan.deviceId}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#64748B] whitespace-nowrap">
                              {formatShortTime(scan.scannedAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Recent Activity */}
          <Card
            title="Recent Activity"
            subtitle="Latest garment detections and smart mirror interactions across StyleHub Fashion Store"
          >
            {recentActivity.length === 0 ? (
              <EmptyState
                compact
                title="No recent device activity"
                description="Run a simulation or open a device workspace to inspect garment activity."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="bg-[#F8FAFC] border-y border-[#E2E8F0] text-[#475569]">
                      <th className="py-2.5 px-3 font-semibold">Time</th>
                      <th className="py-2.5 px-3 font-semibold">Device</th>
                      <th className="py-2.5 px-3 font-semibold">Garment</th>
                      <th className="py-2.5 px-3 font-semibold">Department</th>
                      <th className="py-2.5 px-3 font-semibold">Activity</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {recentActivity.map((row) => (
                      <tr key={row.id} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="py-2.5 px-3 text-[#64748B] whitespace-nowrap">
                          {formatShortTime(row.time)}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[#0F172A] whitespace-nowrap">
                          {row.device}
                        </td>
                        <td className="py-2.5 px-3 text-[#0F172A] max-w-[220px] truncate">
                          {row.garment}
                        </td>
                        <td className="py-2.5 px-3 text-[#475569] whitespace-nowrap">
                          {row.department}
                        </td>
                        <td className="py-2.5 px-3 text-[#475569]">
                          {row.activity}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <StatusBadge
                            status={row.isSimulated ? 'info' : 'online'}
                            label={row.status}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Expandable Advanced Diagnostics */}
          <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
            <button
              type="button"
              onClick={() => setDiagnosticsOpen((v) => !v)}
              aria-expanded={diagnosticsOpen}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-[#2563EB]" />
                <div>
                  <span className="text-[13.5px] font-semibold text-[#0F172A]">Advanced Diagnostics</span>
                  <span className="text-[12px] text-[#64748B] ml-2">
                    Simulated device fleet details and technical event logs
                  </span>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#64748B] transition-transform ${diagnosticsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {diagnosticsOpen && (
              <div className="px-5 pb-5 pt-2 border-t border-[#E2E8F0] bg-[#F8FAFC]/60 space-y-5">
                <div>
                  <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#475569] mb-2">
                    Simulated Device Units ({simulatedReaders.length})
                  </h3>
                  {simulatedReaders.length === 0 ? (
                    <p className="text-[12px] text-[#64748B]">No simulated device units active.</p>
                  ) : (
                    <div className="overflow-x-auto bg-white rounded-lg border border-[#E2E8F0]">
                      <table className="w-full text-left text-[12px]">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                            <th className="py-2 px-3 font-semibold">Unit</th>
                            <th className="py-2 px-3 font-semibold">Zone</th>
                            <th className="py-2 px-3 font-semibold">Mode</th>
                            <th className="py-2 px-3 font-semibold text-right">Events</th>
                            <th className="py-2 px-3 font-semibold text-right">Signal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {simulatedReaders.map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 px-3 font-mono font-medium text-[#0F172A]">{r.readerCode}</td>
                              <td className="py-2 px-3 text-[#475569]">{r.zoneName}</td>
                              <td className="py-2 px-3">
                                <StatusBadge status="info" label="Simulation Mode" />
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums text-[#0F172A]">{r.totalEvents}</td>
                              <td className="py-2 px-3 text-right font-mono text-[#64748B]">
                                {r.avgRssi !== null ? `${r.avgRssi} dBm` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#475569] mb-2">
                    Recent Technical Event Log
                  </h3>
                  {errorHistory.length === 0 ? (
                    <p className="text-[12px] text-[#64748B]">No technical diagnostic events recorded.</p>
                  ) : (
                    <div className="bg-white rounded-lg border border-[#E2E8F0] divide-y divide-[#F1F5F9] text-[12px]">
                      {errorHistory.map((ev) => (
                        <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3">
                          <div className="min-w-0 truncate">
                            <span className="font-mono font-medium text-[#0F172A]">{ev.action}</span>
                            {ev.details && <span className="text-[#64748B] ml-2">{ev.details}</span>}
                          </div>
                          <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                            {formatShortTime(ev.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
