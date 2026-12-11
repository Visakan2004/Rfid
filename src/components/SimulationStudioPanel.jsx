import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Layers,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Square,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  FormField,
  INPUT_CLASS,
  KpiCard,
  LoadingState,
  StatusBadge,
} from './ui.jsx';

export default function SimulationStudioPanel() {
  const { hasPermission } = useAuth();
  const { catalog } = useFilters();
  const { subscribe } = useWebSocket();
  const toast = useToast();

  const canIngest = hasPermission('rfid.ingest');
  const canManage = hasPermission('rfid.manage');
  const canRegenerate = hasPermission('settings.manage');

  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');

  const [scenario, setScenario] = useState('normal_retail');
  const [seed, setSeed] = useState(20261127);
  const [speed, setSpeed] = useState(2);
  const [signalLossThresholdSec, setSignalLossThresholdSec] = useState(90);
  const [returnThresholdSec, setReturnThresholdSec] = useState(120);
  const [targetReaderCode, setTargetReaderCode] = useState('VR-03');
  const [totalSteps, setTotalSteps] = useState(20);

  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false);

  // Virtual reader zone mapping state: { [readerId]: number[] }
  const [zoneDraft, setZoneDraft] = useState({});
  const [savingReaderId, setSavingReaderId] = useState(null);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/rfid/simulation/state');
      setState(res);
      const map = {};
      for (const r of res.virtualReaders || []) {
        map[r.id] = (res.readerZoneAssignments || [])
          .filter((a) => a.reader_id === r.id)
          .map((a) => a.store_zone_id);
      }
      setZoneDraft(map);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState(false);
  }, [loadState]);

  useEffect(() => {
    const unsub1 = subscribe('simulation:state', (payload) => {
      if (payload) setState(payload);
    });
    const unsub2 = subscribe('rfid:event', () => {
      loadState(true);
    });
    return () => {
      unsub1();
      unsub2();
    };
  }, [subscribe, loadState]);

  async function runAction(actionName, endpoint, body = {}) {
    setBusyAction(actionName);
    try {
      const res = await apiRequest(endpoint, { method: 'POST', body });
      if (res.state) setState(res.state);
      else if (res.virtualReaders) setState(res);
      else await loadState(true);
      return res;
    } catch (err) {
      toast.error('Simulation action failed', err.message);
      return null;
    } finally {
      setBusyAction('');
    }
  }

  async function handleStart() {
    const res = await runAction('start', '/api/rfid/simulation/start', {
      scenario,
      seed: Number(seed),
      speed: Number(speed),
      signalLossThresholdSec: Number(signalLossThresholdSec),
      returnThresholdSec: Number(returnThresholdSec),
      targetReaderCode,
      storeId: catalog.stores?.[0]?.id ? Number(catalog.stores[0].id) : null,
      totalSteps: Number(totalSteps),
      immediateSteps: 1,
    });
    if (res) toast.success('Simulation started', `Scenario "${scenario}" running with seed ${seed}.`);
  }

  async function handleReset() {
    const res = await runAction('reset', '/api/rfid/simulation/reset');
    setConfirmResetOpen(false);
    if (res?.ok) {
      toast.success(
        'Studio simulation reset',
        `Cleared ${res.deleted.events} newly generated events. 30-day historical baseline and physical data preserved.`
      );
    }
  }

  async function handleRegenerateBaseline() {
    const res = await runAction('regen', '/api/rfid/simulation/regenerate-baseline', {
      confirm: true,
      seed: Number(seed),
      signalLossThresholdSec: Number(signalLossThresholdSec),
      returnThresholdSec: Number(returnThresholdSec),
    });
    setConfirmRegenOpen(false);
    if (res?.ok) {
      toast.success(
        '30-day baseline regenerated',
        `Rebuilt ${res.baseline.eventsInserted} deterministic events across ${res.baseline.sessionsCreated} sessions (seed ${seed}).`
      );
    }
  }

  function toggleReaderZone(readerId, zoneId) {
    setZoneDraft((prev) => {
      const cur = prev[readerId] || [];
      const next = cur.includes(zoneId) ? cur.filter((id) => id !== zoneId) : [...cur, zoneId];
      return { ...prev, [readerId]: next };
    });
  }

  async function saveReaderZones(readerId) {
    const zoneIds = zoneDraft[readerId] || [];
    if (zoneIds.length === 0) {
      toast.error('Zone required', 'Assign at least one logical zone to each virtual reader.');
      return;
    }
    setSavingReaderId(readerId);
    try {
      const res = await apiRequest(`/api/rfid/virtual-readers/${readerId}/zones`, {
        method: 'PUT',
        body: { zoneIds },
      });
      if (res.state) setState(res.state);
      toast.success('Virtual reader zones updated', 'Many-to-many reader-to-zone mapping saved.');
    } catch (err) {
      toast.error('Update failed', err.message);
    } finally {
      setSavingReaderId(null);
    }
  }

  if (loading) return <LoadingState message="Loading Simulation Studio..." />;
  if (error) return <ErrorState message={error} onRetry={() => loadState(false)} />;
  if (!state) return null;

  const activeRun = state.activeRun;
  const runStatus = activeRun?.status || 'idle';
  const isRunning = runStatus === 'running';
  const isPaused = runStatus === 'paused';
  const progressPct = activeRun?.progress_pct ?? 0;

  const logicalZones = (catalog.zones || []).filter((z) =>
    /^Z(0[1-9]|1[0-2])$/i.test(z.code)
  );

  return (
    <div className="space-y-6">
      {/* Studio Overview KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <KpiCard
                title="Garment Baseline Dataset"
                value={state.stats.garmentsTotal}
                subValue={`${state.stats.garmentsWomen} Women's • ${state.stats.garmentsMen} Men's (+ imported catalog)`}
                icon={Layers}
              />
              <KpiCard
                title="30-Day Baseline Events"
                value={state.stats.baselineEvents}
                subValue={state.baselineRun ? `Run ${state.baselineRun.run_code} • Seed ${state.baselineRun.seed}` : 'SIMULATED'}
                icon={Database}
              />
              <KpiCard
                title="Live Studio Run Events"
                value={state.stats.studioEvents}
                subValue={activeRun ? `${activeRun.run_code} (${activeRun.events_processed} processed)` : 'Live buffer empty — Reset clears only live'}
                icon={Zap}
              />
              <KpiCard
                title="Historical Workbook (30d)"
                value={state.stats.historicalImportedEvents ?? 0}
                subValue="SYNTHETIC • Protected on live reset"
                icon={Radio}
              />
      </div>

      {/* Simulation Controls & Configuration */}
      <Card
        title="Simulation Studio Controls & Configuration"
        subtitle="Pipeline A (Synthetic RFID) — all generated telemetry is tagged SIMULATED and kept separate from physical hardware."
        action={
          <div className="flex items-center gap-2">
            <StatusBadge status={runStatus} label={`Status: ${runStatus.toUpperCase()}`} />
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => loadState(true)}>
              Refresh
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Progress Bar */}
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] mb-2">
              <span className="font-medium text-[#172033]">
                {activeRun
                  ? `Run ${activeRun.run_code} • Scenario: ${activeRun.scenario} • Seed: ${activeRun.seed}`
                  : 'Ready to launch a new simulation run (30-day baseline active)'}
              </span>
              <span className="font-mono font-semibold text-[#2563EB]">{progressPct}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <FormField label="Scenario" htmlFor="sim-scenario">
              <select
                id="sim-scenario"
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
                className={INPUT_CLASS}
              >
                {(state.scenarios || []).map((sc) => (
                  <option key={sc.id} value={sc.id}>{sc.label}</option>
                ))}
              </select>
            </FormField>

            <FormField label="Random Seed" htmlFor="sim-seed">
              <input
                id="sim-seed"
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </FormField>

            <FormField label="Simulation Speed" htmlFor="sim-speed">
              <select
                id="sim-speed"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className={INPUT_CLASS}
              >
                <option value={0.5}>0.5x (Slow)</option>
                <option value={1}>1x (Normal)</option>
                <option value={2}>2x (Fast)</option>
                <option value={5}>5x (Rapid)</option>
                <option value={10}>10x (Burst)</option>
              </select>
            </FormField>

            <FormField label="Steps in Run" htmlFor="sim-steps">
              <input
                id="sim-steps"
                type="number"
                min={1}
                max={100}
                value={totalSteps}
                onChange={(e) => setTotalSteps(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </FormField>

            <FormField label="Signal-Loss Threshold (sec)" htmlFor="sim-sigloss">
              <input
                id="sim-sigloss"
                type="number"
                min={15}
                max={600}
                value={signalLossThresholdSec}
                onChange={(e) => setSignalLossThresholdSec(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </FormField>

            <FormField label="Return-to-Rack Threshold (sec)" htmlFor="sim-return">
              <input
                id="sim-return"
                type="number"
                min={15}
                max={900}
                value={returnThresholdSec}
                onChange={(e) => setReturnThresholdSec(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </FormField>

            <FormField label="Target Virtual Reader" htmlFor="sim-reader">
              <select
                id="sim-reader"
                value={targetReaderCode}
                onChange={(e) => setTargetReaderCode(e.target.value)}
                className={INPUT_CLASS}
              >
                {(state.virtualReaders || []).map((r) => (
                  <option key={r.id} value={r.reader_code}>{r.reader_code} — {r.name}</option>
                ))}
              </select>
            </FormField>
          </div>

          <p className="text-[12px] text-[#64748B]">
            {(state.scenarios || []).find((s) => s.id === scenario)?.description}
          </p>

          {/* Action Buttons */}
          {canIngest && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F1F5F9]">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  icon={Play}
                  disabled={isRunning}
                  loading={busyAction === 'start'}
                  onClick={handleStart}
                >
                  Start
                </Button>
                <Button
                  variant="secondary"
                  icon={Pause}
                  disabled={!isRunning}
                  loading={busyAction === 'pause'}
                  onClick={() => runAction('pause', '/api/rfid/simulation/pause')}
                >
                  Pause
                </Button>
                <Button
                  variant="secondary"
                  icon={Play}
                  disabled={!isPaused}
                  loading={busyAction === 'resume'}
                  onClick={() => runAction('resume', '/api/rfid/simulation/resume')}
                >
                  Resume
                </Button>
                <Button
                  variant="tertiary"
                  icon={Square}
                  disabled={!isRunning && !isPaused}
                  loading={busyAction === 'stop'}
                  onClick={() => runAction('stop', '/api/rfid/simulation/stop')}
                >
                  Stop
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="tertiary"
                  icon={RotateCcw}
                  loading={busyAction === 'reset'}
                  onClick={() => setConfirmResetOpen(true)}
                >
                  Reset Studio Activity
                </Button>
                {canRegenerate && (
                  <Button
                    variant="destructive"
                    icon={Settings2}
                    loading={busyAction === 'regen'}
                    onClick={() => setConfirmRegenOpen(true)}
                  >
                    Regenerate Baseline
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* 4 Configurable Virtual Readers & Zone Assignments */}
      <Card
        title="Virtual Readers & Logical Zone Assignments"
        subtitle="Four configurable virtual readers mapped many-to-many across logical zones Z01–Z06 (not physical Skanixa hardware connections)."
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(state.virtualReaders || []).map((vr) => {
            const assignedIds = zoneDraft[vr.id] || [];
            const storeZones = logicalZones.filter((z) => String(z.store_id) === String(vr.store_id));
            return (
              <div key={vr.id} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[12px] font-bold text-[#2563EB]">{vr.reader_code}</span>
                      <StatusBadge status={vr.status} label={vr.status} />
                    </div>
                    <h4 className="text-[13.5px] font-semibold text-[#172033] mt-0.5">{vr.name}</h4>
                    <p className="text-[11px] text-[#64748B]">
                      Events recorded: {vr.total_events?.toLocaleString() || 0} • Primary Zone: {vr.primary_zone_code || '—'}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Save}
                      loading={savingReaderId === vr.id}
                      onClick={() => saveReaderZones(vr.id)}
                    >
                      Save Zones
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {storeZones.map((z) => {
                    const checked = assignedIds.includes(z.id);
                    return (
                      <label
                        key={z.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-medium'
                            : 'bg-white border-[#E2E8F0] text-[#475569]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canManage}
                          checked={checked}
                          onChange={() => toggleReaderZone(vr.id, z.id)}
                          className="rounded border-[#CBD5E1] text-[#2563EB]"
                        />
                        <span className="truncate">{z.code} {z.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Live Simulation Event Feed */}
      <Card
        title="Simulation Event Feed"
        subtitle="Latest synthetic events generated across Pipeline A (all records carry SIMULATED provenance)"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                <th className="py-2 pr-3 font-semibold">Timestamp</th>
                <th className="py-2 pr-3 font-semibold">Event ID</th>
                <th className="py-2 pr-3 font-semibold">Garment / EPC</th>
                <th className="py-2 pr-3 font-semibold">Zone</th>
                <th className="py-2 pr-3 font-semibold">Reader</th>
                <th className="py-2 pr-3 font-semibold">Type / Status</th>
                <th className="py-2 font-semibold text-right">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {(state.recentSimEvents || []).slice(0, 15).map((ev) => (
                <tr key={ev.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                    {ev.event_timestamp?.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#2563EB] whitespace-nowrap">{ev.event_uid}</td>
                  <td className="py-2 pr-3">
                    <div className="font-medium text-[#172033] truncate max-w-[210px]">{ev.product_name || ev.tag_epc}</div>
                    <div className="text-[11px] font-mono text-[#94A3B8]">{ev.tag_epc}</div>
                  </td>
                  <td className="py-2 pr-3 text-[#475569] whitespace-nowrap">
                    {ev.zone_code ? `${ev.zone_code} — ${ev.zone_name}` : ev.zone_name || '—'}
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#475569]">{ev.reader_code}</td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={ev.status} label={ev.status} />
                      <span className="text-[11px] text-[#64748B]">{ev.event_type}</span>
                    </div>
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <StatusBadge
                      status="simulated"
                      label={ev.is_baseline ? 'SIMULATED (Baseline)' : 'SIMULATED (Studio)'}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        onConfirm={handleReset}
        title="Reset Studio Simulation Activity"
        description="This clears ONLY newly generated Simulation Studio runs and events. The 30-day historical baseline and all physical hardware records will remain untouched."
        confirmLabel="Reset Studio Activity"
      />

      <ConfirmDialog
        open={confirmRegenOpen}
        onClose={() => setConfirmRegenOpen(false)}
        onConfirm={handleRegenerateBaseline}
        title="Regenerate 30-Day Historical Baseline"
        description={`This will rebuild the 30-day synthetic baseline dataset using seed ${seed}. Physical hardware data (Pipeline B) will NOT be deleted.`}
        confirmLabel="Regenerate Baseline"
        destructive
      />
    </div>
  );
}
