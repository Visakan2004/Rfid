import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Compass,
  Eye,
  Flame,
  Footprints,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  Square,
  Tag,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import DigitalTwinScene3D, {
  CAMERA_PRESETS,
  MIRROR_POSITIONS,
  READER_POSITIONS,
  STORE_ZONES_LAYOUT,
  TRIAL_ROOM_POSITIONS,
} from '../components/DigitalTwinScene3D.jsx';
import Store2DMiniMap from '../components/Store2DMiniMap.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import {
  BillingDetailPanel,
  GarmentTrackerPanel,
  JourneyReplayPanel,
  ReaderDetailPanel,
  SmartMirrorDetailPanel,
  TrialRoomDetailPanel,
  ZoneIntelligencePanel,
} from '../components/TwinInspectorPanels.jsx';
import { playRfidChirp, playSweepCompleteChime } from '../utils/rfidAudio.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../components/ui.jsx';

const TWIN_MODES = [
  { key: 'twin', label: 'Digital Twin', icon: Building2 },
  { key: 'journey', label: 'Journey Replay', icon: Route },
  { key: 'rfid', label: 'RFID Mode', icon: Radio },
  { key: 'heatmap', label: 'Heatmap', icon: Flame },
  { key: 'mirror', label: 'Smart Mirror', icon: Monitor },
];

const DEPARTMENT_TABS = [
  { key: '', label: 'All Areas', zoneCode: null },
  { key: 'men', label: "Men's Wear", zoneCode: 'MEN' },
  { key: 'women', label: "Women's Wear", zoneCode: 'WOMEN' },
  { key: 'kids', label: "Kids' Wear", zoneCode: 'KIDS' },
  { key: 'trial', label: 'Trial Room', zoneCode: 'TRIAL' },
  { key: 'billing', label: 'Billing / Checkout', zoneCode: 'BILLING' },
];

const HEATMAP_METRICS = [
  { key: 'interactions', label: 'Interaction Count' },
  { key: 'qualified', label: 'Qualified Interactions' },
  { key: 'avg_duration', label: 'Avg Interaction Duration' },
  { key: 'unique_epcs', label: 'Unique EPCs' },
];

const HOUR_WINDOWS = [
  { key: 'all', label: 'All Hours', from: '', to: '' },
  { key: 'morning', label: 'Morning (10–13)', from: '10', to: '13' },
  { key: 'afternoon', label: 'Afternoon (14–17)', from: '14', to: '17' },
  { key: 'evening', label: 'Evening (18–22)', from: '18', to: '22' },
];

export default function StoreDigitalTwinPage() {
  const navigate = useNavigate();
  const { filters } = useFilters();
  const { status: wsStatus, subscribe } = useWebSocket();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modes & Visibility (Phase 9)
  const [twinMode, setTwinMode] = useState('twin'); // 'twin' | 'journey' | 'rfid' | 'heatmap' | 'mirror'
  const [heatmapMetric, setHeatmapMetric] = useState('interactions');
  const [hourWindowKey, setHourWindowKey] = useState('all');
  const [showZones, setShowZones] = useState(true);
  const [showReaders, setShowReaders] = useState(true);
  const [showMirrors, setShowMirrors] = useState(true);
  const [showProducts, setShowProducts] = useState(true);
  const [showCoverage, setShowCoverage] = useState(false);

  // Camera & Viewport (Phase 2)
  const [navMode, setNavMode] = useState('orbit');
  const [wallCutaway, setWallCutaway] = useState(true);
  const [cameraPreset, setCameraPreset] = useState('perspective');
  const [zoomSignal, setZoomSignal] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [audioMuted, setAudioMuted] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [cameraPose, setCameraPose] = useState({ x: 0, z: 17.8, yaw: 0 });

  // Selection & Inspector State
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [selectedZone, setSelectedZone] = useState(null);
  const [selectedTrialRoom, setSelectedTrialRoom] = useState(null);
  const [selectedReader, setSelectedReader] = useState(null);
  const [selectedMirror, setSelectedMirror] = useState(null);
  const [inspectorTab, setInspectorTab] = useState('zone'); // 'zone' | 'trial' | 'billing' | 'garment' | 'replay' | 'rfid' | 'mirror'
  const [detailProductId, setDetailProductId] = useState(null);

  // Search & Garment Tracking (Phase 4)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedGarmentEpc, setSelectedGarmentEpc] = useState(null);
  const [garmentDetail, setGarmentDetail] = useState(null);
  const [garmentLoading, setGarmentLoading] = useState(false);
  const [pulseTrigger, setPulseTrigger] = useState(null);

  // Journey Replay State (Phase 3)
  const [replayDate, setReplayDate] = useState('');
  const [journeysData, setJourneysData] = useState(null);
  const [journeysLoading, setJourneysLoading] = useState(false);
  const [activeJourney, setActiveJourney] = useState(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayProgress, setReplayProgress] = useState(0);

  // Live Simulation Control State (Phase 9)
  const [simBusy, setSimBusy] = useState(false);
  const [simNotice, setSimNotice] = useState('');

  const hourWindow = useMemo(
    () => HOUR_WINDOWS.find((h) => h.key === hourWindowKey) || HOUR_WINDOWS[0],
    [hourWindowKey]
  );

  const loadTwin = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const qs = buildQuery({
        ...filters,
        heatmapMetric,
        hourFrom: hourWindow.from || undefined,
        hourTo: hourWindow.to || undefined,
      });
      const res = await apiRequest(`/api/analytics/digital-twin${qs}`);
      setData(res);
      setSelectedZone((prev) => {
        if (prev && res.zones?.some((z) => z.id === prev.id)) {
          return res.zones.find((z) => z.id === prev.id);
        }
        return res.zones?.find((z) => z.code === 'MEN') || res.zones?.[0] || null;
      });
      setSelectedTrialRoom((prev) => {
        if (prev && res.trialRooms?.some((r) => r.room_code === prev.room_code)) {
          return res.trialRooms.find((r) => r.room_code === prev.room_code);
        }
        return res.trialRooms?.[0] || null;
      });
      if (!replayDate && res.availableReplayDates?.length) {
        setReplayDate(res.availableReplayDates[0].date);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filters, heatmapMetric, hourWindow, replayDate]);

  useEffect(() => {
    loadTwin(false);
  }, [loadTwin]);

  const loadJourneys = useCallback(async (targetDate, dept) => {
    setJourneysLoading(true);
    try {
      const qs = buildQuery({
        date: targetDate || undefined,
        department: dept || undefined,
        limit: 25,
      });
      const res = await apiRequest(`/api/analytics/digital-twin/journeys${qs}`);
      setJourneysData(res);
      if (!targetDate && res.date) setReplayDate(res.date);
      setActiveJourney(res.journeys?.[0] || null);
      setReplayProgress(0);
      setReplayPlaying(false);
    } catch {
      setJourneysData(null);
    } finally {
      setJourneysLoading(false);
    }
  }, []);

  useEffect(() => {
    if (twinMode === 'journey') {
      loadJourneys(replayDate, selectedDepartment);
    }
  }, [twinMode, replayDate, selectedDepartment, loadJourneys]);

  // Animate replay scrubber smoothly when Playing
  useEffect(() => {
    if (!replayPlaying || !activeJourney || twinMode !== 'journey') return undefined;
    const id = setInterval(() => {
      setReplayProgress((prev) => {
        const next = prev + 0.015 * replaySpeed;
        if (next >= 1) {
          setReplayPlaying(false);
          return 1;
        }
        return next;
      });
    }, 60);
    return () => clearInterval(id);
  }, [replayPlaying, activeJourney, replaySpeed, twinMode]);

  useEffect(() => {
    const unsub1 = subscribe('rfid:event', (msg) => {
      const ev = msg?.payload || msg;
      const zoneCode = ev?.zone_code || 'Z01';
      setPulseTrigger({ zoneCode, ts: Date.now() });
      playRfidChirp(ev?.rssi ?? -56, audioMuted);
    });
    const unsub2 = subscribe('simulation:state', () => loadTwin(true));
    return () => {
      unsub1();
      unsub2();
    };
  }, [subscribe, loadTwin, audioMuted]);

  const zones = useMemo(
    () => (data?.zones || []).filter((z) => Boolean(STORE_ZONES_LAYOUT[String(z.code || '').toUpperCase()])),
    [data]
  );
  const readers = useMemo(
    () => (data?.readers || []).filter((r) => !String(r.reader_code).startsWith('Mirror')),
    [data]
  );
  const trialRooms = useMemo(() => data?.trialRooms || [], [data]);
  const smartMirrors = useMemo(() => data?.smartMirrors || [], [data]);
  const departmentSessions = useMemo(() => data?.departmentSessions || [], [data]);
  const garmentNodes = data?.garmentNodes || [];

  const focusCameraOnZoneCode = useCallback((code) => {
    if (navMode !== 'orbit') return;
    const layout = STORE_ZONES_LAYOUT[String(code || '').toUpperCase()];
    if (!layout) return;
    setCameraPreset({
      pos: [layout.x * 0.68, 9.6, layout.z + 8.8],
      target: [layout.x, 0.25, layout.z],
    });
  }, [navMode]);

  const handleSelectZone = (zone, shouldFocusCamera = false) => {
    if (!zone) return;
    setSelectedZone(zone);
    setSelectedTrialRoom(null);
    setSelectedReader(null);
    setSelectedMirror(null);
    const code = String(zone.code || '').toUpperCase();
    if (code === 'TRIAL') {
      setInspectorTab('trial');
      if (!selectedTrialRoom && trialRooms.length) setSelectedTrialRoom(trialRooms[0]);
    } else if (code === 'BILLING') {
      setInspectorTab('billing');
    } else {
      setInspectorTab('zone');
    }
    setPanelOpen(true);

    const layout = STORE_ZONES_LAYOUT[code];
    if (layout) {
      setSelectedDepartment(layout.dept);
      if (shouldFocusCamera) focusCameraOnZoneCode(code);
    }
  };

  const handleSelectTrialRoom = (room) => {
    if (!room) return;
    setSelectedTrialRoom(room);
    setSelectedReader(null);
    setSelectedMirror(null);
    setSelectedDepartment('trial');
    const trialArea = zones.find((item) => item.code === 'TRIAL');
    if (trialArea) setSelectedZone(trialArea);
    setInspectorTab('trial');
    setPanelOpen(true);
    const pos = TRIAL_ROOM_POSITIONS[room.room_code];
    if (pos && navMode === 'orbit') {
      setCameraPreset({ pos: [pos.x, 6.4, pos.z + 6.2], target: [pos.x, 0.8, pos.z] });
    }
  };

  const handleSelectDepartment = (tab) => {
    setSelectedDepartment(tab.key);
    setSelectedTrialRoom(null);
    setSelectedReader(null);
    setSelectedMirror(null);
    if (tab.zoneCode) {
      const z = zones.find((item) => String(item.code).toUpperCase() === tab.zoneCode);
      if (z) handleSelectZone(z, true);
      else focusCameraOnZoneCode(tab.zoneCode);
    } else {
      setInspectorTab('zone');
      setCameraPreset({ ...CAMERA_PRESETS.perspective });
    }
  };

  const handleSelectReader = (reader) => {
    if (!reader) return;
    setSelectedReader(reader);
    setSelectedTrialRoom(null);
    setSelectedMirror(null);
    setInspectorTab('rfid');
    setPanelOpen(true);
    setPulseTrigger({ zoneCode: reader.areaCode || 'WOMEN', ts: Date.now() });
    const pos = READER_POSITIONS[reader.reader_code];
    if (pos && navMode === 'orbit') {
      setCameraPreset({ pos: [pos.x + 2.5, 7.6, pos.z + 6.4], target: [pos.x, 1.4, pos.z] });
    }
  };

  const handleSelectMirror = (mirror) => {
    if (!mirror) return;
    setSelectedMirror(mirror);
    setSelectedReader(null);
    setInspectorTab('mirror');
    setPanelOpen(true);
    setSelectedDepartment('trial');
    const trialArea = zones.find((z) => String(z.code).toUpperCase() === 'TRIAL');
    if (trialArea) setSelectedZone(trialArea);
    const matchingRoom = trialRooms.find((r) => r.mirror_code === mirror.mirror_code);
    if (matchingRoom) setSelectedTrialRoom(matchingRoom);
    const pos = MIRROR_POSITIONS[mirror.mirror_code];
    if (pos && navMode === 'orbit') {
      setCameraPreset({ pos: [pos.x, 4.8, pos.z + 5.2], target: [pos.x, 1.1, pos.z] });
    }
  };

  const handleChangeTrialRoomStatus = async (roomCode, status) => {
    try {
      await apiRequest(`/api/analytics/digital-twin/trial-rooms/${encodeURIComponent(roomCode)}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      await loadTwin(true);
    } catch (err) {
      setSimNotice(err.message);
    }
  };

  const handleMirrorAction = async (mirrorCode, action, value) => {
    try {
      await apiRequest('/api/analytics/digital-twin/mirror-interact', {
        method: 'POST',
        body: JSON.stringify({ mirrorCode, action, value }),
      });
      setSimNotice(`Mirror ${mirrorCode}: ${value} recorded (SIMULATED).`);
      await loadTwin(true);
    } catch (err) {
      setSimNotice(err.message);
    }
  };

  const handleTrackGarmentByKey = useCallback(async (idOrEpc) => {
    const key = String(idOrEpc || '').trim();
    if (!key) return;
    setSelectedGarmentEpc(key);
    setInspectorTab('garment');
    setPanelOpen(true);
    setGarmentLoading(true);
    try {
      const detail = await apiRequest(`/api/analytics/digital-twin/garment/${encodeURIComponent(key)}`);
      setGarmentDetail(detail);
      const lastZc = detail?.product?.lastZoneCode;
      if (lastZc) {
        const z = zones.find((item) => String(item.code).toUpperCase() === String(lastZc).toUpperCase());
        if (z) setSelectedZone(z);
        focusCameraOnZoneCode(lastZc);
      }
    } catch {
      setGarmentDetail(null);
    } finally {
      setGarmentLoading(false);
    }
  }, [zones, focusCameraOnZoneCode]);

  const handleModeChange = (modeKey) => {
    setTwinMode(modeKey);
    setPanelOpen(true);
    if (modeKey === 'journey') {
      setInspectorTab('replay');
    } else if (modeKey === 'rfid') {
      setShowReaders(true);
      setShowCoverage(true);
      setInspectorTab('rfid');
      if (!selectedReader && readers.length) setSelectedReader(readers[0]);
    } else if (modeKey === 'mirror') {
      setShowMirrors(true);
      setInspectorTab('mirror');
      if (!selectedMirror && smartMirrors.length) handleSelectMirror(smartMirrors[0]);
    } else if (modeKey === 'heatmap') {
      setInspectorTab('zone');
    } else {
      setInspectorTab('zone');
    }
  };

  const handleSweepZone = () => {
    const code = selectedZone?.code || 'Z01';
    setPulseTrigger({ zoneCode: code, ts: Date.now() });
    playSweepCompleteChime(audioMuted);
  };

  const handleSimulationAction = async (action, body = {}) => {
    setSimBusy(true);
    setSimNotice('');
    try {
      await apiRequest(`/api/rfid/simulation/${action}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setSimNotice(`Simulation ${action} executed.`);
      await loadTwin(true);
    } catch (err) {
      setSimNotice(err.message);
    } finally {
      setSimBusy(false);
    }
  };

  const handleResetCamera = () => {
    setNavMode('orbit');
    setSelectedDepartment('');
    setSelectedReader(null);
    setSelectedMirror(null);
    setCameraPreset({ ...CAMERA_PRESETS.perspective });
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return garmentNodes
      .filter(
        (g) =>
          String(g.epc || '').toLowerCase().includes(q) ||
          String(g.sku || '').toLowerCase().includes(q) ||
          String(g.name || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [garmentNodes, searchQuery]);

  const trackedTrailProp = useMemo(() => {
    if (!garmentDetail?.movementTrail?.length) return null;
    return {
      ...garmentDetail.product,
      trail: garmentDetail.movementTrail.map((m) => ({ zoneCode: m.zoneCode, label: m.zoneName })),
    };
  }, [garmentDetail]);

  const simStatus = data?.simulationRun?.status || 'idle';
  const simScenario = data?.simulationRun?.scenario || 'standby';
  const areaLabel = data?.store?.floor_area_sqm ? `${data.store.floor_area_sqm} sq.m · ` : '';

  return (
    <div className="space-y-3.5">
      <PageHeader
        title="3D Store Digital Twin"
        subtitle={`${data?.store?.name || 'StyleHub Fashion Store'} — ${areaLabel}5 functional areas · 3 department sessions · Smart Mirrors inside Trial Rooms`}
        badge={
          <StatusBadge
            status={wsStatus === 'connected' ? 'online' : 'warning'}
            label={wsStatus === 'connected' ? 'WebSocket Live' : 'Standby'}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="secondary" size="sm" icon={Radio} onClick={handleSweepZone}>
              Sweep Zone
            </Button>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => loadTwin(false)}>
              Refresh
            </Button>
          </div>
        }
      />

      {loading && <LoadingState label="Initializing 3D Digital Twin 2.0..." />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadTwin(false)} />}

      {!loading && !error && data && (
        <>
          {/* Compact Enterprise Control Console (Phase 9) */}
          <div className="bg-white border border-[#E5EAF1] rounded-xl px-3.5 py-2.5 space-y-2.5 shadow-[0_1px_2px_rgba(23,43,77,0.04)]">
            {/* Row 1: 5 Modes + Search + Simulation Engine Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap rounded-lg border border-[#E5EAF1] bg-[#F6F8FC] p-0.5 text-[11.5px]">
                {TWIN_MODES.map((m) => {
                  const Icon = m.icon;
                  const active = twinMode === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => handleModeChange(m.key)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                        active ? 'bg-[#2864DC] text-white font-semibold' : 'text-[#718096] hover:text-[#172B4D]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* EPC / SKU Search */}
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="Locate EPC, SKU, or garment..."
                  className="w-full h-8 pl-8 pr-7 text-[12px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                {searchOpen && searchResults.length > 0 && (
                  <div className="absolute left-0 right-0 top-9 z-30 bg-white border border-[#E2E8F0] rounded-xl shadow-lg divide-y divide-[#F1F5F9] overflow-hidden">
                    {searchResults.map((g) => (
                      <button
                        key={g.session_id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery(g.name);
                          handleTrackGarmentByKey(g.epc || g.sku);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-[#EFF6FF] transition-colors cursor-pointer"
                      >
                        <div className="text-[12px] font-semibold text-[#0F172A] truncate">{g.name}</div>
                        <div className="text-[10.5px] font-mono text-[#64748B]">
                          {g.epc || g.sku} · {g.zone_code}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Simulation Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1E3A8A] border border-[#BFDBFE]">
                  Sim: {simStatus} ({simScenario})
                </span>
                <Button
                  variant="primary"
                  size="sm"
                  icon={Play}
                  disabled={simBusy || simStatus === 'running'}
                  onClick={() => handleSimulationAction('start', { scenario: 'normal_retail', speed: 1 })}
                >
                  Start
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={simStatus === 'paused' ? Play : Pause}
                  disabled={simBusy || (simStatus !== 'running' && simStatus !== 'paused')}
                  onClick={() => handleSimulationAction(simStatus === 'paused' ? 'resume' : 'pause')}
                >
                  {simStatus === 'paused' ? 'Resume' : 'Pause'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Square}
                  disabled={simBusy || simStatus === 'stopped' || simStatus === 'idle'}
                  onClick={() => handleSimulationAction('stop')}
                >
                  Stop
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={RotateCcw}
                  disabled={simBusy}
                  onClick={() => handleSimulationAction('reset')}
                >
                  Reset Sim
                </Button>
              </div>
            </div>

            {/* Row 2: Camera Presets + Visibility Toggles + Heatmap Controls */}
            <div className="pt-2 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Camera Views */}
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                  {[
                    ['perspective', 'Perspective'],
                    ['isometric', 'Isometric'],
                    ['top', 'Top-Down'],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setNavMode('orbit');
                        setCameraPreset(key);
                      }}
                      className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                        typeof cameraPreset === 'string' && cameraPreset === key && navMode === 'orbit'
                          ? 'bg-[#2864DC] text-white font-semibold'
                          : 'text-[#718096] hover:text-[#172B4D]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setNavMode((v) => (v === 'walk' ? 'orbit' : 'walk'))}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium cursor-pointer ${
                      navMode === 'walk' ? 'bg-[#2563EB] text-white font-semibold' : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {navMode === 'walk' ? <Footprints className="w-3 h-3" /> : <Compass className="w-3 h-3" />}
                    <span>Walk</span>
                  </button>
                </div>

                {/* Layer Visibility Toggles */}
                {[
                  ['Zones', showZones, setShowZones, MapPin],
                  ['Readers', showReaders, setShowReaders, Radio],
                  ['Mirrors', showMirrors, setShowMirrors, Monitor],
                  ['Products', showProducts, setShowProducts, Tag],
                  ['Coverage', showCoverage, setShowCoverage, Sparkles],
                ].map(([label, state, setter, Icon]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setter((v) => !v)}
                    className={`h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      state ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]' : 'bg-white border-[#E2E8F0] text-[#64748B]'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{label}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setAudioMuted((m) => !m)}
                  className={`h-7 w-7 rounded-lg border flex items-center justify-center cursor-pointer ${
                    audioMuted ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]' : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#2563EB]'
                  }`}
                  title={audioMuted ? 'Unmute RFID Audio' : 'Mute RFID Audio'}
                >
                  {audioMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Heatmap Metric & Hour Window (always compact, emphasized in Heatmap mode) */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#64748B] font-semibold">Metric:</span>
                <select
                  value={heatmapMetric}
                  onChange={(e) => setHeatmapMetric(e.target.value)}
                  className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] font-medium"
                >
                  {HEATMAP_METRICS.map((hm) => (
                    <option key={hm.key} value={hm.key}>{hm.label}</option>
                  ))}
                </select>
                <select
                  value={hourWindowKey}
                  onChange={(e) => setHourWindowKey(e.target.value)}
                  className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] font-medium"
                >
                  {HOUR_WINDOWS.map((hw) => (
                    <option key={hw.key} value={hw.key}>{hw.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Row 3: Department & Zone Focus Tabs */}
            <div className="pt-1.5 border-t border-[#F1F5F9] flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] font-semibold text-[#64748B] mr-1 uppercase tracking-wide">Focus:</span>
              {DEPARTMENT_TABS.map((tab) => {
                const active = selectedDepartment === tab.key;
                return (
                  <button
                    key={tab.key || 'all'}
                    type="button"
                    onClick={() => handleSelectDepartment(tab)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1E3A8A] text-white border-[#1E3A8A] font-semibold'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1E3A8A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
              {simNotice && <span className="ml-auto text-[11px] text-[#2563EB] font-medium">{simNotice}</span>}
            </div>
          </div>

          {/* 3 Department Sessions + Trial Room & Billing Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            {departmentSessions.map((ds) => {
              const active = selectedDepartment === ds.department;
              return (
                <button
                  key={ds.areaCode}
                  type="button"
                  onClick={() => handleSelectDepartment({ key: ds.department, zoneCode: ds.areaCode })}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    active ? 'bg-[#EAF1FF] border-[#2864DD]' : 'bg-white border-[#E5EAF1] hover:border-[#C7DAFC]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#2864DD]">
                    <span>{ds.label} Session</span>
                    <span className="font-mono text-[#718096]">{ds.areaCode}</span>
                  </div>
                  <div className="text-[20px] font-bold text-[#172B4D] tabular-nums mt-0.5">
                    {Number(ds.sessions || 0).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[#718096] truncate">
                    {Number(ds.detections || 0).toLocaleString()} reads · {ds.avgDurationSec}s avg dwell
                    {ds.demographicBreakdowns ? ` (B:${ds.demographicBreakdowns.boys} G:${ds.demographicBreakdowns.girls} Baby:${ds.demographicBreakdowns.baby})` : ''}
                  </div>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => handleSelectDepartment({ key: 'trial', zoneCode: 'TRIAL' })}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                selectedDepartment === 'trial' ? 'bg-[#EAF1FF] border-[#2864DD]' : 'bg-white border-[#E5EAF1] hover:border-[#C7DAFC]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#0E91B2]">
                <span>Trial Rooms ({trialRooms.length})</span>
                <span className="font-mono text-[#718096]">+3 Mirrors</span>
              </div>
              <div className="text-[20px] font-bold text-[#172B4D] tabular-nums mt-0.5">
                {Number(data?.summary?.triedCount || 0).toLocaleString()}
              </div>
              <div className="text-[11px] text-[#718096]">
                {trialRooms.filter((r) => r.status === 'Occupied').length} occupied · Mirrors inside rooms
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDepartment({ key: 'billing', zoneCode: 'BILLING' })}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                selectedDepartment === 'billing' ? 'bg-[#EAF1FF] border-[#15986B]' : 'bg-white border-[#E5EAF1] hover:border-[#C7DAFC]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#15986B]">
                <span>Billing / Checkout</span>
                <span className="font-mono text-[#718096]">POS Only</span>
              </div>
              <div className="text-[20px] font-bold text-[#15986B] tabular-nums mt-0.5">
                ₹{Math.round(Number(data?.billing?.salesValueInr || 0)).toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] text-[#718096]">
                {Number(data?.billing?.unitsSold || 0).toLocaleString()} units sold · {Number(data?.billing?.returnsCount || 0)} returns
              </div>
            </button>
          </div>

          {/* Primary 3D Viewport + Collapsible Inspector Drawer */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className={!fullscreen && panelOpen ? 'xl:col-span-8' : 'xl:col-span-12'}>
              <Card
                noPadding
                title={
                  <span className="inline-flex items-center gap-2 text-[#0F172A]">
                    <Building2 className="w-4 h-4 text-[#2563EB]" />
                    <span>{data.store?.name || 'StyleHub Fashion Store'} — 3D Floor Twin</span>
                  </span>
                }
                subtitle={`Mode: ${TWIN_MODES.find((m) => m.key === twinMode)?.label} · ${data.summary?.qualifiedSessions?.toLocaleString() || 0} qualified sessions · Simulated telemetry`}
                action={
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWallCutaway((v) => !v)}
                      className={`h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                        wallCutaway ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]' : 'bg-white border-[#E2E8F0] text-[#475569]'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>{wallCutaway ? 'Cutaway' : 'Walls'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomSignal((z) => (z >= 0 ? z + 1 : 1))}
                      aria-label="Zoom in"
                      className="w-7 h-7 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] text-[#475569] flex items-center justify-center cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomSignal((z) => (z <= 0 ? z - 1 : -1))}
                      aria-label="Zoom out"
                      className="w-7 h-7 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] text-[#475569] flex items-center justify-center cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleResetCamera}
                      aria-label="Reset camera"
                      className="w-7 h-7 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] text-[#475569] flex items-center justify-center cursor-pointer"
                      title="Reset Camera"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    {!fullscreen && (
                      <button
                        type="button"
                        onClick={() => setPanelOpen((v) => !v)}
                        className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] text-[#475569] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        {panelOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{panelOpen ? 'Hide Panel' : 'Inspector'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFullscreen((v) => !v)}
                      aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      className="w-7 h-7 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] text-[#475569] flex items-center justify-center cursor-pointer"
                    >
                      {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                }
              >
                <div className={`relative w-full ${fullscreen ? 'h-[700px]' : 'h-[360px] sm:h-[480px] lg:h-[580px]'} bg-[#F1F5F9]`}>
                  <DigitalTwinScene3D
                    data={data}
                    twinMode={twinMode}
                    viewMode={twinMode === 'heatmap' ? 'heatmap' : 'default'}
                    heatmapMetric={heatmapMetric}
                    navMode={navMode}
                    wallCutaway={wallCutaway}
                    cameraPreset={cameraPreset}
                    zoomSignal={zoomSignal}
                    selectedDepartment={selectedDepartment}
                    selectedZoneId={selectedZone?.id}
                    selectedTrialRoomCode={selectedTrialRoom?.room_code || null}
                    selectedReaderCode={selectedReader?.reader_code || null}
                    selectedMirrorCode={selectedMirror?.mirror_code || null}
                    selectedGarmentEpc={selectedGarmentEpc}
                    showZones={showZones}
                    showReaders={showReaders}
                    showMirrors={showMirrors}
                    showProducts={showProducts}
                    showCoverage={showCoverage}
                    trackedGarment={trackedTrailProp}
                    activeJourney={activeJourney}
                    journeyProgress={replayProgress}
                    pulseTrigger={pulseTrigger}
                    onSelectZone={(z) => handleSelectZone(z, false)}
                    onSelectTrialRoom={handleSelectTrialRoom}
                    onSelectReader={handleSelectReader}
                    onSelectMirror={handleSelectMirror}
                    onSelectGarment={(g) => handleTrackGarmentByKey(g.epc || g.sku || g.productId)}
                    onCameraMove={setCameraPose}
                  />

                  <div className="hidden sm:block absolute top-3 left-3 z-10">
                    <Store2DMiniMap
                      zones={zones}
                      zoneCoordsMap={STORE_ZONES_LAYOUT}
                      viewMode={twinMode === 'heatmap' ? 'heatmap' : 'default'}
                      selectedZoneId={selectedZone?.id}
                      selectedDepartment={selectedDepartment}
                      cameraPose={cameraPose}
                      onFlyToZone={(z) => handleSelectZone(z, true)}
                    />
                  </div>
                </div>

                {/* Compact Architectural Legend */}
                <div className="px-4 py-2 bg-white border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#475569]">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#EFF6FF] border border-[#2563EB]" />
                      <span>Departments</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                      <span>RFID Reader (Simulated)</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0891B2]" />
                      <span>Smart Mirror</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                      <span>Tracked Garment Pin</span>
                    </span>
                  </div>
                  <span className="text-[#64748B]">
                    All hardware &amp; replay telemetry labeled <strong className="text-[#0F172A]">SIMULATED</strong>
                  </span>
                </div>
              </Card>
            </div>

            {/* Collapsible Multi-Capability Inspector Panel */}
            {!fullscreen && panelOpen && (
              <div className="xl:col-span-4">
                <Card
                  title="Intelligence Inspector"
                  subtitle="Click any zone, garment pin, reader, or Smart Mirror in 3D"
                  action={
                    <button
                      type="button"
                      onClick={() => setPanelOpen(false)}
                      className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      aria-label="Close inspector"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  }
                >
                  {/* Compact Inspector Sub-Tabs */}
                  <div className="grid grid-cols-7 gap-0.5 p-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] mb-3 text-[10px]">
                    {[
                      ['zone', 'Area'],
                      ['trial', 'Rooms'],
                      ['mirror', 'Mirror'],
                      ['billing', 'Billing'],
                      ['garment', 'SKU'],
                      ['rfid', 'RFID'],
                      ['replay', 'Flow'],
                    ].map(([tabKey, label]) => (
                      <button
                        key={tabKey}
                        type="button"
                        onClick={() => setInspectorTab(tabKey)}
                        className={`py-1 rounded-md font-medium cursor-pointer transition-colors ${
                          inspectorTab === tabKey ? 'bg-[#173F91] text-white font-semibold' : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {inspectorTab === 'zone' && (
                    selectedZone ? (
                      selectedZone.code === 'TRIAL' ? (
                        <TrialRoomDetailPanel
                          trialRooms={trialRooms}
                          selectedRoom={selectedTrialRoom}
                          onSelectRoom={handleSelectTrialRoom}
                          onChangeRoomStatus={handleChangeTrialRoomStatus}
                          onInspectMirror={handleSelectMirror}
                          onTrackEpc={handleTrackGarmentByKey}
                        />
                      ) : selectedZone.code === 'BILLING' ? (
                        <BillingDetailPanel billing={data?.billing} />
                      ) : (
                        <ZoneIntelligencePanel
                          zone={selectedZone}
                          heatmapMetric={heatmapMetric}
                          onSelectGarmentEpc={handleTrackGarmentByKey}
                          onOpenProductDrawer={(pid) => setDetailProductId(pid)}
                          onNavigateCatalog={(dept) => navigate(`/admin/products${dept ? `?department=${dept}` : ''}`)}
                        />
                      )
                    ) : (
                      <EmptyState compact title="Select an area" description="Click any of the 5 areas in 3D." />
                    )
                  )}

                  {inspectorTab === 'trial' && (
                    <TrialRoomDetailPanel
                      trialRooms={trialRooms}
                      selectedRoom={selectedTrialRoom}
                      onSelectRoom={handleSelectTrialRoom}
                      onChangeRoomStatus={handleChangeTrialRoomStatus}
                      onInspectMirror={handleSelectMirror}
                      onTrackEpc={handleTrackGarmentByKey}
                    />
                  )}

                  {inspectorTab === 'billing' && (
                    <BillingDetailPanel billing={data?.billing} />
                  )}

                  {inspectorTab === 'garment' && (
                    <GarmentTrackerPanel
                      garmentDetail={garmentDetail}
                      loading={garmentLoading}
                      onOpenProductDrawer={(pid) => setDetailProductId(pid)}
                      onClear={() => {
                        setSelectedGarmentEpc(null);
                        setGarmentDetail(null);
                      }}
                    />
                  )}

                  {inspectorTab === 'replay' && (
                    <JourneyReplayPanel
                      journeysData={journeysData}
                      loading={journeysLoading}
                      selectedDate={replayDate}
                      onChangeDate={(d) => {
                        setReplayDate(d);
                        if (twinMode !== 'journey') setTwinMode('journey');
                      }}
                      activeJourney={activeJourney}
                      onSelectJourney={(j) => {
                        setActiveJourney(j);
                        setReplayProgress(0);
                        setReplayPlaying(false);
                        if (twinMode !== 'journey') setTwinMode('journey');
                      }}
                      isPlaying={replayPlaying}
                      onTogglePlay={() => {
                        if (twinMode !== 'journey') setTwinMode('journey');
                        if (replayProgress >= 1) setReplayProgress(0);
                        setReplayPlaying((p) => !p);
                      }}
                      onResetReplay={() => {
                        setReplayPlaying(false);
                        setReplayProgress(0);
                      }}
                      playbackSpeed={replaySpeed}
                      onChangeSpeed={setReplaySpeed}
                      progress={replayProgress}
                      onSeek={(v) => {
                        setReplayPlaying(false);
                        setReplayProgress(v);
                      }}
                      onTrackEpc={(epc) => handleTrackGarmentByKey(epc)}
                    />
                  )}

                  {inspectorTab === 'rfid' && (
                    <ReaderDetailPanel
                      reader={selectedReader}
                      allReaders={readers}
                      onSelectReader={handleSelectReader}
                      onOpenConsole={() => navigate('/rfid/zx-oh')}
                    />
                  )}

                  {inspectorTab === 'mirror' && (
                    <SmartMirrorDetailPanel
                      mirror={selectedMirror}
                      allMirrors={smartMirrors}
                      onSelectMirror={handleSelectMirror}
                      onMirrorAction={handleMirrorAction}
                      onOpenConsole={() => navigate('/rfid/smart-mirror')}
                    />
                  )}
                </Card>
              </div>
            )}
          </div>
        </>
      )}

      <DressDetailDrawer
        productId={detailProductId}
        onClose={() => setDetailProductId(null)}
      />
    </div>
  );
}
