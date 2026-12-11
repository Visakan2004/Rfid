import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  MapPin,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldAlert,
  Square,
  Wifi,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SectionTabs,
  SkeletonDashboard,
  StatusBadge,
  BiToolbar,
} from '../components/ui.jsx';
import { DeviceStatusBadge } from '../components/RfidStatusBadge.jsx';

function formatHumanTime(ts) {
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

function SpecRow({ label, value, mono = false }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-[#F1F5F9] last:border-b-0 text-[12.5px]">
      <span className="text-[#64748B]">{label}</span>
      <span className={`text-[#0F172A] font-medium text-right ${mono ? 'font-mono text-[12px]' : ''}`}>
        {value ?? <span className="text-[#94A3B8]">Not set</span>}
      </span>
    </div>
  );
}

export default function SkanixaZxOhPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'monitor';
  const { hasPermission } = useAuth();
  const { status: wsStatus, subscribe } = useWebSocket();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [simState, setSimState] = useState(null);
  const [simBusy, setSimBusy] = useState(false);
  const [selectedZoneId, setSelectedZoneId] = useState(null);

  const loadDetail = useCallback(async (isRefresh = false, zoneFilter = selectedZoneId) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const qs = zoneFilter ? `?zoneId=${zoneFilter}` : '';
      const [res, simRes] = await Promise.all([
        apiRequest(`/api/rfid/devices/zx-oh${qs}`),
        apiRequest('/api/rfid/simulation/state').catch(() => null),
      ]);
      setData(res);
      if (simRes) setSimState(simRes);
      setForm((prev) => (isRefresh && prev ? prev : res.configuration));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedZoneId]);

  useEffect(() => {
    loadDetail(false, selectedZoneId);
  }, [loadDetail, selectedZoneId]);

  useEffect(() => {
    const unsub1 = subscribe('rfid:event', () => loadDetail(true, selectedZoneId));
    const unsub2 = subscribe('rfid:reader_status', () => loadDetail(true, selectedZoneId));
    return () => {
      unsub1();
      unsub2();
    };
  }, [subscribe, loadDetail, selectedZoneId]);

  async function handleSimulationAction(action) {
    setSimBusy(true);
    try {
      const body = action === 'start'
        ? { scenario: 'normal_retail', speed: 2, totalSteps: 20, immediateSteps: 2 }
        : {};
      const res = await apiRequest(`/api/rfid/simulation/${action}`, { method: 'POST', body });
      if (res?.state) setSimState(res.state);
      else if (res?.activeRun !== undefined) setSimState(res);
      toast.success(
        action === 'start' ? 'Simulation started' : action === 'stop' ? 'Simulation stopped' : 'Live buffer cleared',
        action === 'reset' ? 'Historical garment data preserved.' : 'RFID detections updated.'
      );
      loadDetail(true, selectedZoneId);
    } catch (err) {
      toast.error('Simulation action failed', err.message);
    } finally {
      setSimBusy(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    try {
      const res = await apiRequest('/api/rfid/devices/zx-oh/test-connection', { method: 'POST', body: {} });
      setTestResult(res);
      if (res.ok) toast.success('Connection verified', res.message);
      else toast.warning('Hardware check', res.message);
      loadDetail(true, selectedZoneId);
    } catch (err) {
      toast.error('Test failed', err.message);
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveConfig(e) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const updated = await apiRequest('/api/rfid/devices/zx-oh/config', {
        method: 'PUT',
        body: form,
      });
      setData(updated);
      setForm(updated.configuration);
      toast.success('Configuration saved', 'Skanixa ZX-O settings updated.');
    } catch (err) {
      toast.error('Save failed', err.message);
    } finally {
      setSaving(false);
    }
  }

  function toggleZoneAssignment(zoneId) {
    if (!form) return;
    const exists = form.assignedZoneIds.includes(zoneId);
    const next = exists
      ? form.assignedZoneIds.filter((id) => id !== zoneId)
      : [...form.assignedZoneIds, zoneId];
    setForm({ ...form, assignedZoneIds: next });
  }

  const canManage = hasPermission('rfid.manage');
  const canIngest = hasPermission('rfid.ingest');
  const info = data?.deviceInfo;
  const live = data?.liveMonitoring;
  const zoneMon = data?.zoneMonitoring;
  const diag = data?.diagnostics;
  const isPhysicalConnected = data?.statuses?.rfidHardware === 'connected';
  const hasSimulatedData = (data?.simulatedFleet?.readers?.length || 0) > 0 || (live?.totalReads || 0) > 0;

  const avgRssiValue = (() => {
    const vals = (live?.events || []).map((e) => Number(e.rssi)).filter((n) => Number.isFinite(n));
    if (vals.length === 0) return '—';
    return `${(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)} dBm`;
  })();

  const visibleZones = zoneMon?.zones || [];
  const selectedZoneObj = visibleZones.find((z) => z.id === selectedZoneId) || null;

  return (
    <div className="space-y-5">
      <SectionTabs section="rfid" />
      <BiToolbar reportType="rfid_telemetry" showReportNav showExport={false} />

      <PageHeader
        title="Skanixa ZX-O"
        subtitle="Garment tracking reader — store zones, garment detections, and recent zone movement."
        badge={
          data ? (
            isPhysicalConnected
              ? <StatusBadge status="online" label="Connected" />
              : hasSimulatedData
                ? <StatusBadge status="info" label="Simulation Mode" />
                : <DeviceStatusBadge status={data.statuses.rfidHardware} />
          ) : null
        }
        actions={
          <>
            <Button variant="tertiary" icon={ArrowLeft} onClick={() => navigate('/rfid')}>
              Back to RFID Devices
            </Button>
            <Button variant="secondary" onClick={() => navigate('/bi/drill/reader/1')}>
              Reader Drill-Through ↗
            </Button>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => loadDetail(true, selectedZoneId)}>
              Refresh
            </Button>
            {isPhysicalConnected && (
              <Button variant="primary" icon={Wifi} loading={testing} onClick={handleTestConnection}>
                Test Connection
              </Button>
            )}
          </>
        }
      />

      {data && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-5 text-[12.5px]">
            <div>
              <span className="text-[#64748B] mr-1.5">Status:</span>
              <span className="font-semibold text-[#0F172A]">
                {isPhysicalConnected ? 'Connected' : 'Simulation Mode'}
              </span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Detections:</span>
              <span className="font-bold text-[#0F172A] tabular-nums">{(live?.totalReads || 0).toLocaleString()}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Unique Garments:</span>
              <span className="font-bold text-[#2563EB] tabular-nums">{(live?.uniqueEpcs || 0).toLocaleString()}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Avg Signal:</span>
              <span className="font-mono font-semibold text-[#0F172A]">{avgRssiValue}</span>
            </div>
          </div>

          {canIngest && (
            <div className="flex flex-wrap items-center gap-2">
              {simState?.isRunning ? (
                <Button variant="secondary" size="sm" icon={Square} loading={simBusy} onClick={() => handleSimulationAction('stop')}>
                  Stop Simulation
                </Button>
              ) : (
                <Button variant="primary" size="sm" icon={Play} loading={simBusy} onClick={() => handleSimulationAction('start')}>
                  Start Simulation
                </Button>
              )}
              <Button variant="secondary" size="sm" icon={RotateCcw} loading={simBusy} onClick={() => handleSimulationAction('reset')}>
                Reset Live Buffer
              </Button>
            </div>
          )}
        </div>
      )}

      {testResult && (
        <div
          role="status"
          className={`px-4 py-2.5 rounded-xl border text-[12.5px] flex items-center justify-between gap-3 ${
            testResult.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15803D]'
              : 'bg-amber-50 border-amber-200 text-[#B45309]'
          }`}
        >
          <div className="flex items-center gap-2">
            {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
            <span>{testResult.message}</span>
          </div>
          <span className="font-mono text-[11px] shrink-0">{formatHumanTime(testResult.checkedAt)}</span>
        </div>
      )}

      {/* Sub-navigation (kept compatible with tests) */}
      <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-white p-1 gap-1">
        {[
          { key: 'monitor', label: 'Live Monitoring & Zones', icon: Radio },
          { key: 'config', label: 'Device Configuration', icon: Settings },
          { key: 'diagnostics', label: 'Diagnostics', icon: Activity },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSearchParams(t.key === 'monitor' ? {} : { tab: t.key })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${
                active ? 'bg-[#2563EB] text-white font-semibold' : 'text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading && <SkeletonDashboard />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadDetail(false, selectedZoneId)} />}

      {!loading && !error && data && activeTab === 'monitor' && (
        <div className="space-y-5">
          {/* Store Zones (10 Clean Canonical Zones — click to filter activity & transitions) */}
          <Card
            title="Store Zones"
            subtitle={selectedZoneObj ? `Filtering detections & transitions by ${selectedZoneObj.name}` : 'Select any zone to filter tag activity and transitions'}
            action={
              selectedZoneId ? (
                <Button variant="secondary" size="sm" onClick={() => setSelectedZoneId(null)}>
                  Show All Zones
                </Button>
              ) : null
            }
          >
            {visibleZones.length === 0 ? (
              <EmptyState compact title="No active zones" description="No garment detections have been recorded across store zones yet." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {visibleZones.map((z) => {
                  const isSelected = selectedZoneId === z.id;
                  const reads = Number(z.total_reads || 0);
                  const garments = Number(z.unique_epcs || 0);
                  return (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => setSelectedZoneId(isSelected ? null : z.id)}
                      className={`text-left rounded-xl p-3.5 transition-all cursor-pointer border ${
                        isSelected
                          ? 'bg-[#EFF6FF] border-[#2563EB] shadow-xs'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-white hover:border-[#93C5FD]'
                      }`}
                    >
                      <div className={`text-[13.5px] font-semibold truncate ${isSelected ? 'text-[#1E3A8A]' : 'text-[#0F172A]'}`}>
                        {z.name}
                      </div>
                      {(garments > 0 || reads > 0) && (
                        <div className="mt-2 flex items-center justify-between text-[11.5px] text-[#64748B] tabular-nums">
                          <span>{garments.toLocaleString()} garments</span>
                          <span>{reads.toLocaleString()} reads</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Recent Zone Transitions + Recent Tag Activity */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Compact Recent Zone Transitions */}
            <Card
              className="xl:col-span-5"
              title="Recent Zone Transitions"
              subtitle={selectedZoneObj ? `Movements involving ${selectedZoneObj.name}` : 'Verified cross-zone garment movements'}
              action={<MapPin className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />}
            >
              {zoneMon.recentTransitions.length === 0 ? (
                <EmptyState
                  compact
                  title="No zone transitions recorded"
                  description={selectedZoneObj ? `No cross-zone garment movements recorded for ${selectedZoneObj.name}.` : 'No recent garment zone transitions recorded.'}
                />
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {zoneMon.recentTransitions.slice(0, 8).map((tr, idx) => (
                    <div key={`${tr.tag_epc}-${tr.transitioned_at}-${idx}`} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                          {tr.product_name || 'Tagged Garment'}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#475569] mt-0.5">
                          <span>{tr.from_zone}</span>
                          <ArrowRight className="w-3 h-3 text-[#2563EB] shrink-0" />
                          <span className="font-medium text-[#1E3A8A]">{tr.to_zone}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[11px] text-[#64748B] whitespace-nowrap">
                          {formatHumanTime(tr.transitioned_at)}
                        </div>
                        {Boolean(tr.is_simulated) && (
                          <span className="inline-block mt-0.5 text-[10px] font-medium text-[#2563EB]">
                            Simulated
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Clean Recent Tag Activity */}
            <Card
              className="xl:col-span-7"
              title="Recent Tag Activity"
              subtitle={selectedZoneObj ? `Latest detections in ${selectedZoneObj.name}` : 'Latest garment detections'}
            >
              {live.events.length === 0 ? (
                <EmptyState
                  compact
                  title="No garment detections"
                  description={selectedZoneObj ? `No RFID detections recorded in ${selectedZoneObj.name}.` : 'Detections will appear here when simulated or live reads arrive.'}
                />
              ) : (
                <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead className="sticky top-0 bg-[#F8FAFC] border-y border-[#E2E8F0] text-[#475569]">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Garment</th>
                        <th className="py-2 px-3 font-semibold">Zone</th>
                        <th className="py-2 px-3 font-semibold">Signal</th>
                        <th className="py-2 px-3 font-semibold">Status</th>
                        <th className="py-2 px-3 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {live.events.map((ev) => (
                        <tr key={ev.id} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 px-3 font-medium text-[#0F172A] truncate max-w-[210px]">
                            {ev.product_name || 'Tagged Garment'}
                          </td>
                          <td className="py-2.5 px-3 text-[#475569] whitespace-nowrap">{ev.zone_name || 'Store Floor'}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                            {ev.rssi != null ? `${ev.rssi} dBm` : '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <StatusBadge
                              status={ev.is_simulated ? 'info' : 'online'}
                              label={ev.is_simulated ? 'Simulated' : 'Live'}
                            />
                          </td>
                          <td className="py-2.5 px-3 text-[11.5px] text-[#64748B] text-right whitespace-nowrap">
                            {formatHumanTime(ev.event_timestamp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {!loading && !error && data && activeTab === 'config' && form && (
        <Card title="Skanixa ZX-O Configuration" subtitle="Configure reader settings and assigned store zones">
          <form onSubmit={handleSaveConfig} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="block text-[12px] font-medium text-[#334155]">
                Reader Name
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#334155]">
                Device IP Address
                <input
                  type="text"
                  placeholder="e.g. 192.168.1.50"
                  value={form.ipAddress}
                  onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#334155]">
                Connection Protocol
                <select
                  value={form.protocol}
                  onChange={(e) => setForm({ ...form, protocol: e.target.value })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="http">HTTP / REST Push</option>
                  <option value="mqtt">MQTT Broker</option>
                  <option value="physical_pending">Simulation / Pending Hardware</option>
                </select>
              </label>
              <label className="block text-[12px] font-medium text-[#334155]">
                RSSI Detection Threshold (dBm)
                <input
                  type="number"
                  min={-110}
                  max={-20}
                  value={form.rssiThreshold}
                  onChange={(e) => setForm({ ...form, rssiThreshold: Number(e.target.value) })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#334155]">
                Read Poll Interval (ms)
                <input
                  type="number"
                  min={100}
                  max={10000}
                  step={100}
                  value={form.readIntervalMs}
                  onChange={(e) => setForm({ ...form, readIntervalMs: Number(e.target.value) })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#334155]">
                Installation Location
                <input
                  type="text"
                  placeholder="e.g. StyleHub Fashion Store Ceiling"
                  value={form.installationLocation}
                  onChange={(e) => setForm({ ...form, installationLocation: e.target.value })}
                  disabled={!canManage}
                  className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </label>
            </div>

            <div>
              <div className="text-[12px] font-semibold text-[#0F172A] mb-2">Assigned Store Zones</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {data.allZones.map((z) => {
                  const checked = form.assignedZoneIds.includes(z.id);
                  return (
                    <label
                      key={z.id}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-[12.5px] cursor-pointer transition-colors ${
                        checked ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1E3A8A]' : 'bg-white border-[#E2E8F0] text-[#334155]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canManage}
                        onChange={() => toggleZoneAssignment(z.id)}
                        className="rounded border-[#CBD5E1] text-[#2563EB]"
                      />
                      <span className="font-medium truncate">{z.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {canManage && (
              <div className="pt-3 border-t border-[#F1F5F9] flex items-center gap-2">
                <Button type="submit" variant="primary" icon={Save} loading={saving}>
                  Save Configuration
                </Button>
                <Button type="button" variant="secondary" icon={Wifi} loading={testing} onClick={handleTestConnection}>
                  Test Connection
                </Button>
              </div>
            )}
          </form>
        </Card>
      )}

      {!loading && !error && data && activeTab === 'diagnostics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5" title="Reader Diagnostics" subtitle="Hardware profile, telemetry mode, and connection health">
            <SpecRow label="Device Model" value={info.model} />
            <SpecRow label="Reader Status" value={isPhysicalConnected ? 'Connected' : 'Simulation Mode'} />
            <SpecRow label="WebSocket Stream" value={<DeviceStatusBadge status={wsStatus} />} />
            <SpecRow label="IP Address" value={info.ipAddress || 'Not configured'} mono />
            <SpecRow label="Protocol" value={info.protocol?.toUpperCase()} />
            <SpecRow label="Event Processing" value={diag.eventProcessingStatus} />
            <SpecRow label="Last Communication" value={formatHumanTime(diag.lastSuccessfulComm)} />
            <div className="pt-4 mt-2 border-t border-[#F1F5F9]">
              <Button variant="primary" icon={Wifi} loading={testing} onClick={handleTestConnection}>
                Test Connection
              </Button>
            </div>
          </Card>

          <Card className="lg:col-span-7" title="Reader Event Logs" subtitle="Recent connection checks and configuration updates">
            {diag.logs.length === 0 ? (
              <EmptyState compact title="No diagnostic logs" description="Run Test Connection to record a diagnostic entry." />
            ) : (
              <div className="divide-y divide-[#F1F5F9] max-h-[360px] overflow-y-auto">
                {diag.logs.map((log) => (
                  <div key={log.id} className="py-2.5 flex items-start justify-between gap-3 text-[12px]">
                    <div className="min-w-0">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase mr-2 ${
                          log.log_level === 'error'
                            ? 'bg-red-50 text-[#DC2626]'
                            : log.log_level === 'warn'
                              ? 'bg-amber-50 text-[#B45309]'
                              : 'bg-emerald-50 text-[#15803D]'
                        }`}
                      >
                        {log.log_level}
                      </span>
                      <span className="text-[#0F172A]">{log.message}</span>
                    </div>
                    <span className="text-[11px] text-[#64748B] shrink-0">
                      {formatHumanTime(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
