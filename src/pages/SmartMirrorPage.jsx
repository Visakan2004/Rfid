import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Monitor,
  Palette,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  Settings,
  Share2,
  ShieldAlert,
  Shirt,
  Sparkles,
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
import { ANALYTICS_COLORS, ChartCard, getCategoryBarColors, HOUR_DAYPART_COLOR, HorizontalBarChart, TrendLineChart, VerticalBarChart } from '../components/Charts.jsx';
import { ConnectionStatusStrip, DeviceStatusBadge } from '../components/RfidStatusBadge.jsx';

const INTERACTION_STYLE = {
  Detected: 'bg-slate-100 text-[#475569] border-slate-200',
  Displayed: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  'Try-on': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Removed: 'bg-emerald-50 text-[#15803D] border-emerald-200',
  Returned: 'bg-amber-50 text-[#B45309] border-amber-200',
};

const TIMELINE_ICONS = [Radio, Shirt, Monitor, Ruler, Sparkles, CreditCard];

function formatCurrency(amount, currency = 'USD') {
  if (amount === null || amount === undefined) return '—';
  const num = Number(amount);
  if (!Number.isFinite(num)) return '—';
  if (currency === 'INR') return `₹${num.toLocaleString('en-IN')}`;
  return `$${num.toFixed(2)}`;
}

function SpecRow({ label, value, mono = false }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-[#F1F5F9] last:border-b-0 text-[12.5px]">
      <span className="text-[#64748B]">{label}</span>
      <span className={`text-[#172033] font-medium text-right ${mono ? 'font-mono text-[12px]' : ''}`}>
        {value ?? <span className="text-[#94A3B8]">Not reported</span>}
      </span>
    </div>
  );
}

export default function SmartMirrorPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'live';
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
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Interactive Smart Mirror Preview state
  const [previewOverride, setPreviewOverride] = useState(null);
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [mirrorRequestMsg, setMirrorRequestMsg] = useState('');
  const [simState, setSimState] = useState(null);
  const [simBusy, setSimBusy] = useState(false);

  const loadDetail = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [res, simRes] = await Promise.all([
        apiRequest('/api/rfid/devices/smart-mirror'),
        apiRequest('/api/rfid/simulation/state').catch(() => null),
      ]);
      setData(res);
      if (simRes) setSimState(simRes);
      setForm((prev) => (isRefresh && prev ? prev : res.configuration));
      if (!isRefresh && res.mirrorPreview?.product) {
        setSelectedSize(res.mirrorPreview.product.currentSize || res.mirrorPreview.product.availableSizes?.[0] || '');
        setSelectedColor(res.mirrorPreview.product.currentColor || res.mirrorPreview.product.availableColors?.[0] || '');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDetail(false);
  }, [loadDetail]);

  useEffect(() => {
    const unsub1 = subscribe('rfid:event', () => loadDetail(true));
    const unsub2 = subscribe('rfid:reader_status', () => loadDetail(true));
    return () => {
      unsub1();
      unsub2();
    };
  }, [subscribe, loadDetail]);

  async function handleTestConnection() {
    setTesting(true);
    try {
      const res = await apiRequest('/api/rfid/devices/smart-mirror/test-connection', { method: 'POST', body: {} });
      setTestResult(res);
      if (res.ok) toast.success('Smart Mirror connected', res.message);
      else toast.warning('Hardware check', res.message);
      loadDetail(true);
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
      const updated = await apiRequest('/api/rfid/devices/smart-mirror/config', {
        method: 'PUT',
        body: form,
      });
      setData(updated);
      setForm(updated.configuration);
      toast.success('Configuration saved', 'RFID Smart Mirror settings updated.');
    } catch (err) {
      toast.error('Save failed', err.message);
    } finally {
      setSaving(false);
    }
  }

  const handleSelectGarmentForMirror = (g) => {
    const sizes = g.availableSizesList || String(g.available_sizes || g.size || 'S, M, L').split(',').map((s) => s.trim()).filter(Boolean);
    const colors = g.availableColorsList || [g.color, 'Midnight Black', 'Ivory White'].filter(Boolean);
    const initialSize = sizes.includes(g.size) ? g.size : (sizes[0] || 'M');
    const initialColor = colors.includes(g.color) ? g.color : (colors[0] || '');

    setPreviewOverride({
      id: g.product_id || g.id,
      name: g.product_name || g.name,
      sku: g.sku,
      imageUrl: g.image_url || g.imageUrl,
      price: g.price,
      currency: g.currency || 'USD',
      stockStatus: g.stock_status || 'in_stock',
      categoryName: g.category_name,
      availableSizes: sizes,
      availableColors: colors,
      currentSize: initialSize,
      currentColor: initialColor,
      sessionId: g.session_id,
    });
    setSelectedSize(initialSize);
    setSelectedColor(initialColor);
    setMirrorRequestMsg('');
  };

  const info = data?.deviceInfo;
  const live = data?.liveActivity;
  const preview = data?.mirrorPreview;
  const analytics = data?.analytics;
  const canManage = hasPermission('rfid.manage');
  const canIngest = hasPermission('rfid.ingest');
  const isPhysicalConnected = data?.statuses?.rfidHardware === 'connected';
  const hasSimMirrorData = (analytics?.mirrorTelemetry?.units?.length || 0) > 0 || (analytics?.totalSessions || 0) > 0;

  async function handleSimulationAction(action) {
    setSimBusy(true);
    try {
      const body = action === 'start'
        ? { scenario: 'fitting_room_interaction', speed: 2, totalSteps: 20, immediateSteps: 2 }
        : {};
      const res = await apiRequest(`/api/rfid/simulation/${action}`, { method: 'POST', body });
      if (res?.state) setSimState(res.state);
      else if (res?.activeRun !== undefined) setSimState(res);
      toast.success(
        action === 'start' ? 'Simulation started' : action === 'stop' ? 'Simulation stopped' : 'Live buffer cleared',
        action === 'reset' ? 'Historical Smart Mirror data preserved.' : 'Mirror activity updated.'
      );
      loadDetail(true);
    } catch (err) {
      toast.error('Simulation action failed', err.message);
    } finally {
      setSimBusy(false);
    }
  }

  const activeMirrorProduct = useMemo(() => {
    return previewOverride || preview?.product || null;
  }, [previewOverride, preview]);

  const occupancyLabel =
    live?.occupancyState === 'occupied'
      ? 'Occupied (Live)'
      : hasSimMirrorData
        ? 'Simulation Mode'
        : 'Standby';

  return (
    <div className="space-y-4">
      <SectionTabs section="rfid" />
      <BiToolbar reportType="product_performance" showReportNav showExport={false} />

      {/* 1. HEADER */}
      <PageHeader
        title="RFID Smart Mirror"
        subtitle={
          info
            ? `Interactive Smart Mirror · Assigned to ${info.assignedFittingRoom}`
            : 'Interactive fitting-room Smart Mirror garment identification and analytics.'
        }
        badge={
          data ? (
            isPhysicalConnected
              ? <StatusBadge status="online" label="Connected" />
              : hasSimMirrorData
                ? <StatusBadge status="info" label="Simulation Mode" />
                : <DeviceStatusBadge status={data.statuses.rfidHardware} />
          ) : null
        }
        actions={
          <>
            <Button variant="tertiary" icon={ArrowLeft} onClick={() => navigate('/rfid')}>
              Back to RFID Devices
            </Button>
            <Button variant="secondary" onClick={() => navigate('/bi/drill/mirror/SM-01')}>
              Mirror Drill-Through ↗
            </Button>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => loadDetail(true)}>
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
              <span className="text-[#64748B] mr-1.5">Mirror Status:</span>
              <span className="font-semibold text-[#0F172A]">{isPhysicalConnected ? 'Connected' : 'Simulation Mode'}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Assigned Zone:</span>
              <span className="font-semibold text-[#0F172A]">{info?.assignedFittingRoom || 'Z10 — Smart Mirror Zone'}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Garments Detected:</span>
              <span className="font-bold text-[#0F172A] tabular-nums">{(analytics?.totalGarmentsTried || 0).toLocaleString()}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Sessions:</span>
              <span className="font-bold text-[#2563EB] tabular-nums">{(analytics?.totalSessions || 0).toLocaleString()}</span>
            </div>
            <div>
              <span className="text-[#64748B] mr-1.5">Avg Duration:</span>
              <span className="font-semibold text-[#0F172A] tabular-nums">{analytics?.avgDurationSec || 0}s</span>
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
          <span className="font-mono text-[11px] shrink-0">{testResult.checkedAt.slice(0, 19).replace('T', ' ')}</span>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="inline-flex flex-wrap rounded-xl border border-[#E2E8F0] bg-white p-1 gap-1">
        {[
          { key: 'live', label: 'Smart Mirror & Live Activity', icon: Monitor },
          { key: 'analytics', label: 'Fitting Room Analytics', icon: BarChart3 },
          { key: 'config', label: 'Configuration', icon: Settings },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSearchParams(t.key === 'live' ? {} : { tab: t.key })}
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
      {!loading && error && <ErrorState message={error} onRetry={() => loadDetail(false)} />}

      {!loading && !error && data && activeTab === 'live' && (
        <div className="space-y-4">
          {/* 2. COMPACT DEVICE HEALTH SECTION */}
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#64748B]">RFID Reader</div>
                  <div className="mt-1">
                    {isPhysicalConnected
                      ? <StatusBadge status="online" label="Connected" />
                      : hasSimMirrorData
                        ? <StatusBadge status="info" label="Simulation Mode" />
                        : <DeviceStatusBadge status={data.statuses.rfidHardware} />}
                  </div>
                </div>
                <Radio className="w-4 h-4 text-[#2563EB]" />
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#64748B]">Telemetry Mode</div>
                  <div className="mt-1">
                    <StatusBadge
                      status={isPhysicalConnected ? 'online' : 'info'}
                      label={isPhysicalConnected ? 'Live Hardware' : 'Simulation Mode'}
                    />
                  </div>
                </div>
                <Wifi className="w-4 h-4 text-[#2563EB]" />
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#64748B]">Smart Mirror Display</div>
                  <div className="mt-1">
                    {data.statuses.smartMirrorDisplay === 'connected'
                      ? <StatusBadge status="online" label="Connected" />
                      : hasSimMirrorData
                        ? <StatusBadge status="info" label="Interactive Preview" />
                        : <DeviceStatusBadge status={data.statuses.smartMirrorDisplay} />}
                  </div>
                </div>
                <Monitor className="w-4 h-4 text-[#2563EB]" />
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex items-center justify-between">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#64748B]">Last Heartbeat</div>
                  <div className="text-[12.5px] font-mono font-semibold text-[#172033] mt-1 truncate">
                    {info.lastHeartbeat ? info.lastHeartbeat.slice(0, 19).replace('T', ' ') : 'No heartbeat'}
                  </div>
                </div>
                <Clock className="w-4 h-4 text-[#64748B] shrink-0" />
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-[#F1F5F9]">
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#2563EB] hover:text-[#1D4ED8] cursor-pointer"
              >
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
                <span>{detailsOpen ? 'Hide Device Details' : 'Show Device Details'}</span>
              </button>

              {detailsOpen && (
                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1 bg-[#F8FAFC] rounded-xl p-3 border border-[#E2E8F0]">
                  <SpecRow label="Device ID" value={info.deviceId} mono />
                  <SpecRow label="Assigned Fitting Room" value={info.assignedFittingRoom} />
                  <SpecRow label="Reader Model" value={info.readerModel} />
                  <SpecRow label="IP Address" value={info.ipAddress || 'Not configured'} mono />
                  <SpecRow label="Firmware / Software" value={info.softwareVersion || 'Not reported'} mono />
                  <SpecRow
                    label="Last Successful Comm"
                    value={info.lastSuccessfulComm ? info.lastSuccessfulComm.slice(0, 19).replace('T', ' ') : 'None recorded'}
                    mono
                  />
                </div>
              )}
            </div>
          </Card>

          {/* 4. SMART MIRROR INTERFACE PREVIEW (HIGHEST PRIORITY) */}
          <section aria-label="Smart Mirror Interface Preview">
            <div className="rounded-3xl bg-gradient-to-b from-slate-800 to-slate-900 p-3 sm:p-4 shadow-xl border border-slate-700/80">
              {/* Outer Mirror Bezel Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 text-slate-300 text-[11.5px]">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${data.statuses.smartMirrorDisplay === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  <span className="font-semibold tracking-wider uppercase text-white">
                    {info.assignedFittingRoom} — Interactive Smart Mirror
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {previewOverride && (
                    <button
                      type="button"
                      onClick={() => setPreviewOverride(null)}
                      className="px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-white cursor-pointer"
                    >
                      Reset to Latest
                    </button>
                  )}
                  {preview?.capabilities?.outfitSharingEnabled && (
                    <button
                      type="button"
                      onClick={() => setMirrorRequestMsg('Lookbook link prepared for sharing.')}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share Look</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Inner Mirror Glass Surface */}
              <div className="rounded-2xl bg-[#0B1220] border border-white/10 p-5 sm:p-7 text-white">
                {!activeMirrorProduct ? (
                  <div className="py-12 text-center text-slate-400 text-[13px]">
                    No catalog product available to preview on the Smart Mirror.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-5 gap-7 items-center">
                    {/* LEFT SIDE (40%): Large High-Quality Garment Photograph */}
                    <div className="lg:col-span-2 flex justify-center">
                      <div className="w-full max-w-[300px] aspect-[3/4] rounded-2xl bg-white p-3.5 flex items-center justify-center overflow-hidden shadow-lg ring-1 ring-white/15">
                        <img
                          src={activeMirrorProduct.imageUrl || '/images/dresses/drs-evn-101.jpg'}
                          alt={activeMirrorProduct.name}
                          className="w-full h-full object-contain transition-transform duration-300 hover:scale-[1.03]"
                        />
                      </div>
                    </div>

                    {/* RIGHT SIDE (60%): Customer-Facing Interactive Details & Controls */}
                    <div className="lg:col-span-3 space-y-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-[11.5px] uppercase tracking-widest text-blue-300 font-semibold">
                            {activeMirrorProduct.categoryName || 'Featured Garment'} • SKU {activeMirrorProduct.sku}
                          </div>
                          <h2 className="text-[24px] sm:text-[28px] font-semibold text-white leading-tight mt-1">
                            {activeMirrorProduct.name}
                          </h2>
                        </div>
                        <div className="text-right">
                          <div className="text-[24px] font-bold text-white tabular-nums">
                            {formatCurrency(activeMirrorProduct.price, activeMirrorProduct.currency)}
                          </div>
                          <span
                            className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              activeMirrorProduct.stockStatus === 'out_of_stock'
                                ? 'bg-red-500/20 text-red-200 border border-red-400/30'
                                : activeMirrorProduct.stockStatus === 'low_stock'
                                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                            }`}
                          >
                            {activeMirrorProduct.stockStatus === 'out_of_stock'
                              ? 'Out of Stock'
                              : activeMirrorProduct.stockStatus === 'low_stock'
                                ? 'Low Stock'
                                : 'In Stock'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <div className="flex items-center gap-1.5 text-[12px] text-slate-300 mb-2">
                            <Ruler className="w-3.5 h-3.5 text-blue-300" />
                            <span>Available Sizes</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {(activeMirrorProduct.availableSizes || ['S', 'M', 'L']).map((sz) => (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => setSelectedSize(sz)}
                                className={`min-w-[44px] h-10 px-3 rounded-xl text-[13px] font-semibold border transition-colors cursor-pointer ${
                                  selectedSize === sz
                                    ? 'bg-[#2563EB] border-[#60A5FA] text-white'
                                    : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/15'
                                }`}
                              >
                                {sz}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center gap-1.5 text-[12px] text-slate-300 mb-2">
                            <Palette className="w-3.5 h-3.5 text-blue-300" />
                            <span>Available Colours</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {(activeMirrorProduct.availableColors || []).map((clr) => (
                              <button
                                key={clr}
                                type="button"
                                onClick={() => setSelectedColor(clr)}
                                className={`h-10 px-3.5 rounded-xl text-[12.5px] font-medium border transition-colors cursor-pointer ${
                                  selectedColor === clr
                                    ? 'bg-[#2563EB] border-[#60A5FA] text-white'
                                    : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/15'
                                }`}
                              >
                                {clr}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {preview?.capabilities?.sizeRequestEnabled && (
                          <button
                            type="button"
                            onClick={() =>
                              setMirrorRequestMsg(`Associate notified: Size ${selectedSize || 'alternative'} requested for ${activeMirrorProduct.name}.`)
                            }
                            className="h-11 px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-[13.5px] font-semibold text-white transition-colors cursor-pointer"
                          >
                            Request Another Size
                          </button>
                        )}
                        {preview?.capabilities?.colorRequestEnabled && (
                          <button
                            type="button"
                            onClick={() =>
                              setMirrorRequestMsg(`Associate notified: "${selectedColor || 'alternative'}" colour requested for ${activeMirrorProduct.name}.`)
                            }
                            className="h-11 px-5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-[13.5px] font-semibold text-white transition-colors cursor-pointer"
                          >
                            Request Another Colour
                          </button>
                        )}
                      </div>

                      {mirrorRequestMsg && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-[12.5px] text-emerald-200">
                          {mirrorRequestMsg}
                        </div>
                      )}

                      {preview?.relatedSuggestions?.length > 0 && (
                        <div className="pt-4 border-t border-white/10">
                          <div className="text-[12px] text-slate-300 font-medium mb-2.5">Complete the Look — Related Recommendations</div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {preview.relatedSuggestions.map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => handleSelectGarmentForMirror(rel)}
                                className="rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 p-2 text-left transition-colors cursor-pointer flex items-center gap-2.5"
                              >
                                <img
                                  src={rel.image_url || '/images/dresses/drs-evn-101.jpg'}
                                  alt={rel.name}
                                  className="w-10 h-12 rounded-lg object-contain bg-white p-0.5 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="text-[11.5px] font-medium text-white truncate">{rel.name}</div>
                                  <div className="text-[10.5px] text-slate-400 mt-0.5 truncate">{rel.color || rel.category_name}</div>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 3. LIVE FITTING ROOM ACTIVITY (BALANCED TWO-COLUMN LAYOUT) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            {/* LEFT SIDE – DETECTED GARMENTS */}
            <Card
              className="xl:col-span-8"
              title="Detected Garments"
              subtitle="Click any garment to preview it on the Smart Mirror interface above"
              action={
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569]">
                    Room: {occupancyLabel}
                  </span>
                </div>
              }
            >
              {live.garments.length === 0 ? (
                <EmptyState compact title="No garments recorded" description="Detected garments will appear here when tagged items enter the fitting room." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                        <th className="py-2 pr-3 font-semibold">Garment</th>
                        <th className="py-2 pr-3 font-semibold">SKU / EPC</th>
                        <th className="py-2 pr-3 font-semibold">Category</th>
                        <th className="py-2 pr-3 font-semibold">Detected</th>
                        <th className="py-2 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {live.garments.map((g) => {
                        const isSelected = activeMirrorProduct?.id === g.product_id && (!previewOverride || previewOverride.sessionId === g.session_id);
                        return (
                          <tr
                            key={g.session_id}
                            onClick={() => handleSelectGarmentForMirror(g)}
                            className={`cursor-pointer transition-colors ${isSelected ? 'bg-[#EFF6FF]/75' : 'hover:bg-[#F8FAFC]'}`}
                          >
                            <td className="py-2.5 pr-3">
                              <div className="flex items-center gap-2.5">
                                <img
                                  src={g.image_url || '/images/fashion/men-sht-301.svg'}
                                  alt={g.product_name}
                                  className="w-9 h-9 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#172033] truncate max-w-[190px]">{g.product_name}</div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    {g.isHistorical && (
                                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-[#64748B]">Historical</span>
                                    )}
                                    {g.isDemo && (
                                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-50 text-[#B45309]">Demo Data</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                              <div>{g.sku}</div>
                              <div className="text-[10px] text-[#94A3B8]">{g.tag_epc}</div>
                            </td>
                            <td className="py-2.5 pr-3 text-[#475569] whitespace-nowrap">{g.category_name || 'Apparel'}</td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                              {g.start_time?.slice(0, 16).replace('T', ' ')}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium border ${INTERACTION_STYLE[g.interactionStatus] || INTERACTION_STYLE.Detected}`}>
                                {g.interactionStatus}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* RIGHT SIDE – ACTIVITY TIMELINE */}
            <Card className="xl:col-span-4" title="Activity Timeline" subtitle="Chronological fitting-room interaction sequence">
              <ol className="space-y-3">
                {live.timeline.map((step, idx) => {
                  const Icon = TIMELINE_ICONS[idx] || Activity;
                  const done = step.status === 'completed' || step.status === 'matched';
                  return (
                    <li key={step.step} className="flex items-start gap-3">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                          done
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#2563EB]'
                            : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#94A3B8]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-medium text-[#172033] leading-snug">
                          {step.step}. {step.label}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B] mt-0.5">
                          {step.timestamp ? step.timestamp.slice(0, 19).replace('T', ' ') : step.status}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Card>
          </div>
        </div>
      )}

      {/* 5. FITTING ROOM ANALYTICS TAB */}
      {!loading && !error && data && activeTab === 'analytics' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <Card>
              <div className="text-[11.5px] text-[#64748B]">Total Fitting-Room Sessions</div>
              <div className="text-[26px] font-bold text-[#172033] tabular-nums mt-1">{analytics.totalSessions.toLocaleString()}</div>
            </Card>
            <Card>
              <div className="text-[11.5px] text-[#64748B]">Total Garments Tried</div>
              <div className="text-[26px] font-bold text-[#172033] tabular-nums mt-1">{analytics.totalGarmentsTried.toLocaleString()}</div>
            </Card>
            <Card>
              <div className="text-[11.5px] text-[#64748B]">Try-On-to-Purchase Conversion</div>
              <div className="text-[26px] font-bold text-[#2563EB] tabular-nums mt-1">
                {analytics.conversionAvailable ? `${analytics.tryOnToPurchaseConversionPct}%` : 'Unavailable'}
              </div>
              <p className="text-[10.5px] text-[#64748B] mt-0.5">{analytics.conversionNote}</p>
            </Card>
            <Card>
              <div className="text-[11.5px] text-[#64748B]">Unpurchased Try-Ons</div>
              <div className="text-[26px] font-bold text-[#172033] tabular-nums mt-1">{analytics.unpurchasedTryOns.toLocaleString()}</div>
            </Card>
            <Card>
              <div className="text-[11.5px] text-[#64748B]">Avg Session Duration</div>
              <div className="text-[26px] font-bold text-[#172033] tabular-nums mt-1">{analytics.avgDurationSec}s</div>
            </Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartCard title="Daily Fitting-Room Activity" subtitle="Daily qualified fitting-room sessions">
              <TrendLineChart
                labels={(analytics.dailyTrends || []).map((d) => d.date_bucket)}
                yLabel="Sessions"
                height={220}
                datasets={[{ label: 'Fitting Room Sessions', data: (analytics.dailyTrends || []).map((d) => d.sessions), color: ANALYTICS_COLORS.smartMirror, fill: true }]}
              />
            </ChartCard>

            <ChartCard title="Try-On vs Purchase (POS-Matched)" subtitle="Purchases counted strictly from POS-correlated sessions">
              <VerticalBarChart
                labels={['Unpurchased Try-Ons', 'POS-Matched Purchases']}
                yLabel="Sessions"
                height={220}
                datasets={[{ label: 'Sessions', data: [analytics.unpurchasedTryOns, analytics.soldAfterTryOn || 0], colors: [ANALYTICS_COLORS.warning, ANALYTICS_COLORS.success] }]}
              />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <Card className="xl:col-span-5" title="Most Tried Products Ranking" subtitle="Top garments brought into fitting rooms">
              <div className="divide-y divide-[#F1F5F9]">
                {analytics.mostTriedProducts.map((p, idx) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-[12px]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-[#64748B] w-4">#{idx + 1}</span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[#172033] truncate">{p.name}</div>
                        <div className="text-[11px] text-[#64748B] font-mono">{p.sku} • {p.category_name}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold text-[#2563EB] tabular-nums">{p.try_count} tries</div>
                      <div className="text-[11px] text-[#15803D] tabular-nums">{p.sold_count} sold</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <ChartCard className="xl:col-span-7" title="Hourly Fitting-Room Activity & Category Engagement" subtitle="Hourly occupancy distribution">
              <VerticalBarChart
                labels={analytics.occupancyTrends.map((t) => t.hour_bucket)}
                yLabel="Sessions"
                height={220}
                datasets={[{
                  label: 'Hourly Sessions',
                  data: analytics.occupancyTrends.map((t) => t.sessions),
                  colors: analytics.occupancyTrends.map((t) => HOUR_DAYPART_COLOR(Number(String(t.hour_bucket).split(':')[0] || 12))),
                }]}
              />
            </ChartCard>
          </div>

          {analytics.categoryEngagement?.length > 0 && (
            <ChartCard title="Product Category Engagement" subtitle="Fitting-room try-ons by garment category">
              <HorizontalBarChart
                labels={analytics.categoryEngagement.map((c) => c.category_name)}
                values={analytics.categoryEngagement.map((c) => c.try_count)}
                label="Try-On Sessions"
                multiColor
                colors={getCategoryBarColors(analytics.categoryEngagement.map((c) => c.category_name))}
                height={200}
              />
            </ChartCard>
          )}

          {analytics.mirrorTelemetry?.units?.length > 0 && (
            <Card
              title="RFID Smart Mirror (SIMULATED) — 30-Day Mirror Sessions & UI Events"
              subtitle="SYNTHETIC dataset across Mirror-01 and Mirror-02 (interactive fitting-room UI events)"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                {analytics.mirrorTelemetry.units.map((u) => (
                  <div key={u.mirror_code} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12.5px] font-bold text-[#172033]">{u.mirror_code} — {u.zone_label}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                        SIMULATED
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-2 text-[11.5px]">
                      <div>
                        <span className="text-[#64748B] block">Sessions</span>
                        <span className="font-semibold text-[#172033] tabular-nums">{u.total_sessions.toLocaleString()}</span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block">UI Events</span>
                        <span className="font-semibold text-[#2563EB] tabular-nums">{u.total_events.toLocaleString()}</span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block">Avg Stay</span>
                        <span className="font-semibold text-[#172033] tabular-nums">{u.avg_duration_sec}s</span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block">Unique EPCs</span>
                        <span className="font-semibold text-[#172033] tabular-nums">{u.unique_garments.toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {analytics.mirrorTelemetry.eventBreakdown?.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {analytics.mirrorTelemetry.eventBreakdown.map((ev) => (
                    <div key={ev.event_type} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[11px]">
                      <div className="font-mono font-semibold text-[#172033] truncate">{ev.event_type}</div>
                      <div className="text-[15px] font-bold text-[#2563EB] tabular-nums mt-0.5">{ev.total_events.toLocaleString()}</div>
                      <div className="text-[#64748B] mt-0.5">{ev.success_count} ok • {ev.no_response_count} idle</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* 6. CONFIGURATION TAB */}
      {!loading && !error && data && activeTab === 'config' && form && (
        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Card title="Device Information" subtitle="Mirror identity, room assignment, and reader pairing">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block text-[12px] font-medium text-[#334155]">
                  Device Name
                  <input
                    type="text"
                    value={form.deviceName}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, deviceName: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#172033]"
                  />
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  Device ID
                  <input
                    type="text"
                    value={form.deviceId}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#172033]"
                  />
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  Fitting-Room Assignment
                  <select
                    value={form.assignedFittingRoomZoneId || ''}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, assignedFittingRoomZoneId: e.target.value ? Number(e.target.value) : null })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#172033]"
                  >
                    <option value="">Select Fitting Room Zone</option>
                    {data.fittingRooms.map((z) => (
                      <option key={z.id} value={z.id}>{z.code} — {z.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  RFID Reader Connection
                  <select
                    value={form.rfidReaderCode}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, rfidReaderCode: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#172033]"
                  >
                    <option value="">Auto-detect by Fitting Room Zone</option>
                    {data.availableReaders.map((r) => (
                      <option key={r.id} value={r.reader_code}>{r.reader_code} — {r.name}</option>
                    ))}
                  </select>
                </label>
              </div>
            </Card>

            <Card title="Network Configuration" subtitle="Mirror IP endpoint and transport protocol">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <label className="block text-[12px] font-medium text-[#334155]">
                  IP Address
                  <input
                    type="text"
                    placeholder="e.g. 192.168.1.75"
                    value={form.ipAddress || ''}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#172033]"
                  />
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  Connection Protocol
                  <select
                    value={form.networkProtocol || 'http'}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, networkProtocol: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] text-[#172033]"
                  >
                    <option value="http">HTTP / REST</option>
                    <option value="mqtt">MQTT</option>
                    <option value="websocket">WebSocket</option>
                  </select>
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  Port
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={form.networkPort || 8080}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, networkPort: Number(e.target.value) })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#172033]"
                  />
                </label>
              </div>
            </Card>

            <Card title="Smart Mirror Settings" subtitle="Display, catalog sync, sizes/colours, and shopper interactions">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mb-3">
                <label className="block text-[12px] font-medium text-[#334155]">
                  Display Brightness (%)
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={form.displayBrightness}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, displayBrightness: Number(e.target.value) })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#172033]"
                  />
                </label>
                <label className="block text-[12px] font-medium text-[#334155]">
                  Idle Screen Timeout (sec)
                  <input
                    type="number"
                    min={10}
                    max={600}
                    value={form.displayTimeoutSec}
                    disabled={!canManage}
                    onChange={(e) => setForm({ ...form, displayTimeoutSec: Number(e.target.value) })}
                    className="mt-1 w-full h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[13px] font-mono text-[#172033]"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { key: 'displayEnabled', label: 'Smart Mirror Display Enabled' },
                  { key: 'sizeRequestEnabled', label: 'Allow Size Requests' },
                  { key: 'colorRequestEnabled', label: 'Allow Colour Requests' },
                  { key: 'outfitSharingEnabled', label: 'Enable Outfit Sharing' },
                ].map((opt) => (
                  <label key={opt.key} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[12px] text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form[opt.key])}
                      disabled={!canManage}
                      onChange={(e) => setForm({ ...form, [opt.key]: e.target.checked })}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </Card>

            <Card title="Integration" subtitle="RFID events, product database, POS system, and WebSocket status">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-3">
                {[
                  { key: 'productInfoIntegration', label: 'Product Catalogue Integration' },
                  { key: 'inventoryIntegration', label: 'Inventory Synchronization' },
                  { key: 'posIntegration', label: 'POS System Correlation' },
                ].map((opt) => (
                  <label key={opt.key} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[12px] text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form[opt.key])}
                      disabled={!canManage}
                      onChange={(e) => setForm({ ...form, [opt.key]: e.target.checked })}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                <SpecRow label="RFID Event Connection" value={<DeviceStatusBadge status={data.statuses.rfidHardware} />} />
                <SpecRow label="WebSocket Connection" value={<DeviceStatusBadge status={wsStatus} />} />
              </div>
            </Card>
          </div>

          {canManage && (
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" icon={Save} loading={saving}>
                Save Configuration
              </Button>
              <Button type="button" variant="secondary" icon={Wifi} loading={testing} onClick={handleTestConnection}>
                Test Connection
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
