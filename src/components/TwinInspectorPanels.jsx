import React from 'react';
import {
  ArrowRight,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { Button, StatusBadge } from './ui.jsx';
import { getColourSwatch } from '../utils/catalogueTaxonomy.js';

function formatShortTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts).slice(11, 19);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function JourneyReplayPanel({
  journeysData,
  loading,
  selectedDate,
  onChangeDate,
  activeJourney,
  onSelectJourney,
  isPlaying,
  onTogglePlay,
  onResetReplay,
  playbackSpeed,
  onChangeSpeed,
  progress,
  onSeek,
  onTrackEpc,
}) {
  const dates = journeysData?.availableDates || [];
  const journeys = journeysData?.journeys || [];
  const steps = activeJourney?.steps || [];
  const currentStepIdx = steps.length > 0 ? Math.min(steps.length - 1, Math.floor(progress * steps.length)) : -1;

  return (
    <div className="space-y-3">
      <div className="px-3 py-2 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] text-[#1E3A8A] leading-relaxed">
        <strong>SIMULATED Anonymous Replay:</strong> Built strictly from chronological recorded RFID tag &amp; Smart Mirror sessions. Identities are never inferred or fabricated.
      </div>

      {/* Date + Speed Controls */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B] mb-1">
            Historical Date
          </label>
          <select
            value={selectedDate || ''}
            onChange={(e) => onChangeDate(e.target.value)}
            className="w-full h-8 px-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[12px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
          >
            {dates.length === 0 && <option value="">Latest Day</option>}
            {dates.map((d) => {
              const dateStr = typeof d === 'string' ? d : d.date;
              const cnt = typeof d === 'object' ? d.events : null;
              return (
                <option key={dateStr} value={dateStr}>
                  {cnt != null ? `${dateStr} (${cnt})` : dateStr}
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B] mb-1">
            Playback Speed
          </label>
          <select
            value={playbackSpeed}
            onChange={(e) => onChangeSpeed(Number(e.target.value))}
            className="w-full h-8 px-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[12px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
          >
            {[0.5, 1, 2, 4].map((s) => (
              <option key={s} value={s}>{s}× Speed</option>
            ))}
          </select>
        </div>
      </div>

      {/* Playback Transport */}
      <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              size="sm"
              icon={isPlaying ? Pause : Play}
              onClick={onTogglePlay}
              disabled={!activeJourney}
            >
              {isPlaying ? 'Pause' : 'Play Replay'}
            </Button>
            <Button variant="secondary" size="sm" icon={RotateCcw} onClick={onResetReplay} disabled={!activeJourney}>
              Reset
            </Button>
          </div>
          <span className="text-[11px] font-mono text-[#475569]">
            {Math.round(progress * 100)}%
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(progress * 100)}
          onChange={(e) => onSeek(Number(e.target.value) / 100)}
          className="w-full accent-[#2563EB] cursor-pointer"
          disabled={!activeJourney}
        />
      </div>

      {/* Recorded Anonymous Sessions List */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
            Recorded Sessions ({journeys.length})
          </span>
          {loading && <span className="text-[10.5px] text-[#2563EB]">Loading…</span>}
        </div>
        <div className="max-h-40 overflow-y-auto space-y-1.5 pr-0.5">
          {journeys.map((j, idx) => {
            const selected = activeJourney?.journeyId === j.journeyId;
            const zoneChain = (j.steps || []).map((s) => s.zoneCode).join(' → ');
            return (
              <button
                key={j.journeyId}
                type="button"
                onClick={() => onSelectJourney(j)}
                className={`w-full text-left p-2 rounded-lg border transition-colors cursor-pointer ${
                  selected ? 'bg-[#EFF6FF] border-[#2563EB]' : 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                    Path #{idx + 1} · {zoneChain || 'Zone Read'}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {j.hasMirrorInteraction && (
                      <span className="px-1.5 py-0.5 rounded bg-cyan-50 text-[#0E7490] text-[9.5px] font-semibold">Mirror</span>
                    )}
                    {j.hasPosCheckout && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9.5px] font-semibold">POS</span>
                    )}
                  </div>
                </div>
                <div className="text-[10.5px] text-[#64748B] mt-0.5 flex items-center justify-between gap-2">
                  <span className="truncate">{j.productName || j.sku}</span>
                  <span className="font-mono shrink-0">{j.eventCount || steps.length} ev · {j.durationSec || 0}s</span>
                </div>
              </button>
            );
          })}
          {!loading && journeys.length === 0 && (
            <div className="text-[11.5px] text-[#64748B] p-3 text-center border border-dashed border-[#CBD5E1] rounded-lg">
              No recorded movement sessions found for this date/filter.
            </div>
          )}
        </div>
      </div>

      {/* Selected Replay Event Timeline */}
      {activeJourney && (
        <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F172A]">
              Chronological Events
            </span>
            {activeJourney.epc && (
              <button
                type="button"
                onClick={() => onTrackEpc(activeJourney.epc)}
                className="text-[11px] text-[#2563EB] hover:underline font-medium cursor-pointer"
              >
                Track EPC ↗
              </button>
            )}
          </div>
          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
            {steps.map((s, idx) => {
              const active = idx === currentStepIdx;
              return (
                <div
                  key={`${s.timestamp}-${idx}`}
                  className={`p-2 rounded-lg border text-[11.5px] ${
                    active ? 'bg-[#EFF6FF] border-[#2563EB]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F172A]">
                      {s.zoneCode} · {s.zoneName}
                    </span>
                    <span className="font-mono text-[10.5px] text-[#64748B]">
                      {formatShortTime(s.timestamp)}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#475569] mt-0.5 flex items-center justify-between">
                    <span>{s.eventType}{s.readerCode ? ` · ${s.readerCode}` : ''}</span>
                    <span>{s.rssi != null ? `${s.rssi} dBm` : s.dataSourceLabel || 'SIMULATED'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function GarmentTrackerPanel({ garmentDetail, loading, onOpenProductDrawer, onClear }) {
  if (loading) {
    return <div className="py-6 text-center text-[12px] text-[#64748B]">Loading garment telemetry…</div>;
  }
  if (!garmentDetail?.product) {
    return (
      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-dashed border-[#CBD5E1] text-[12px] text-[#64748B]">
        Click any coloured garment pin inside the 3D floor plan or search by EPC/SKU above to inspect live &amp; historical movement.
      </div>
    );
  }

  const { product, chronologicalEvents = [], movementTrail = [], mirrorSessions = [], posTransactions = [] } = garmentDetail;
  const swatch = getColourSwatch(product.color);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-bold text-[#0F172A] leading-snug">{product.name}</div>
          <div className="text-[11px] font-mono text-[#64748B] mt-0.5">
            {product.sku} · {product.epc || 'No EPC mapped'}
          </div>
        </div>
        <button type="button" onClick={onClear} className="text-[11px] text-[#64748B] hover:text-[#0F172A] cursor-pointer">
          Clear
        </button>
      </div>

      {/* Metadata Badges */}
      <div className="grid grid-cols-2 gap-1.5 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Department</div>
          <div className="font-semibold text-[#0F172A] capitalize">{product.department}</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Category</div>
          <div className="font-semibold text-[#0F172A] truncate">{product.category_name || 'Apparel'}</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-full border border-[#CBD5E1] shrink-0" style={{ backgroundColor: swatch.hex }} />
          <div>
            <div className="text-[10px] uppercase text-[#64748B]">Colour</div>
            <div className="font-semibold text-[#0F172A]">{product.color || '—'}</div>
          </div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Size</div>
          <div className="font-semibold text-[#0F172A]">{product.size || '—'}</div>
        </div>
      </div>

      {/* Last Known Detection */}
      <div className="p-2.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11.5px] space-y-1">
        <div className="font-semibold text-[#1E3A8A] flex items-center justify-between">
          <span>Last Detected Zone</span>
          <span className="font-mono text-[10.5px]">{product.lastZoneCode || '—'}</span>
        </div>
        <div className="text-[#0F172A] font-medium">{product.lastZoneName || 'Awaiting telemetry'}</div>
        <div className="text-[10.5px] text-[#475569] flex items-center justify-between">
          <span>Reader: {product.lastReaderCode || '—'}</span>
          <span>{product.lastDetectedAt ? new Date(product.lastDetectedAt).toLocaleString() : '—'}</span>
        </div>
      </div>

      {onOpenProductDrawer && product.id && (
        <Button
          variant="secondary"
          size="sm"
          icon={ExternalLink}
          className="w-full"
          onClick={() => onOpenProductDrawer(product.id)}
        >
          Open Product Detail Sheet
        </Button>
      )}

      {/* Chronological Zone Trail */}
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] mb-1.5">
          Chronological Movement ({movementTrail.length} zones)
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {movementTrail.map((m, idx) => (
            <React.Fragment key={`${m.zoneCode}-${idx}`}>
              <span className="px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[10.5px] font-semibold text-[#0F172A]">
                {m.zoneCode}
              </span>
              {idx < movementTrail.length - 1 && <ArrowRight className="w-3 h-3 text-[#94A3B8]" />}
            </React.Fragment>
          ))}
          {movementTrail.length === 0 && (
            <span className="text-[11px] text-[#64748B]">No historical zone transitions recorded.</span>
          )}
        </div>
      </div>

      {/* Recent Chronological Events */}
      <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
        {chronologicalEvents.slice(0, 10).map((ev, i) => (
          <div key={i} className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-[#0F172A] truncate">{ev.zone_code} · {ev.zone_name}</div>
              <div className="text-[10px] text-[#64748B]">{ev.event_type || 'read'} · {ev.reader_code || 'Simulated'}</div>
            </div>
            <div className="text-right font-mono text-[10px] text-[#475569] shrink-0">
              {formatShortTime(ev.event_timestamp)}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#E2E8F0] text-[11px]">
        <div className="p-2 rounded-lg bg-cyan-50/60 border border-cyan-200">
          <div className="text-[#0E7490] font-semibold">{mirrorSessions.length} Mirror Sessions</div>
        </div>
        <div className="p-2 rounded-lg bg-emerald-50/60 border border-emerald-200">
          <div className="text-emerald-700 font-semibold">{posTransactions.length} POS Sales</div>
        </div>
      </div>
    </div>
  );
}

export function ZoneIntelligencePanel({
  zone,
  heatmapMetric,
  onSelectGarmentEpc,
  onOpenProductDrawer,
  onNavigateCatalog,
}) {
  if (!zone) return null;
  const topProducts = zone.topProducts || [];
  const popularColors = zone.popularColors || [];
  const popularSizes = zone.popularSizes || [];
  const categoryPerf = zone.categoryPerformance || [];

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-mono font-bold text-[10.5px]">
            {zone.code}
          </span>
          <h4 className="text-[14px] font-bold text-[#0F172A] mt-1">{zone.name}</h4>
          <div className="text-[11px] text-[#64748B] capitalize">{zone.department} · {zone.category || 'Zone'}</div>
        </div>
        {typeof zone.growthPct === 'number' && (
          <StatusBadge
            status={zone.growthPct >= 0 ? 'online' : 'warning'}
            label={`${zone.growthPct >= 0 ? '+' : ''}${zone.growthPct}% vs prior`}
          />
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Sessions ({heatmapMetric})</div>
          <div className="text-[15px] font-bold text-[#0F172A]">{Number(zone.sessions || 0).toLocaleString()}</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Detections · Qualified</div>
          <div className="text-[14px] font-bold text-[#1E3A8A]">
            {Number(zone.detections || 0).toLocaleString()} · {Number(zone.qualified_sessions || 0).toLocaleString()}
          </div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Avg Dwell · Repeat</div>
          <div className="text-[14px] font-bold text-[#0F172A]">
            {Number(zone.avg_dwell_sec || zone.avg_duration_sec || 0).toFixed(1)}s · {zone.repeatRatePct ?? 0}%
          </div>
        </div>
        <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200">
          <div className="text-[10px] uppercase text-emerald-700">POS Units Sold</div>
          <div className="text-[15px] font-bold text-emerald-800">{Number(zone.posUnitsSold || 0).toLocaleString()}</div>
        </div>
      </div>

      {/* Kids' Wear Demographic Sub-Breakdown (Boys / Girls / Baby preserved internally) */}
      {zone.demographicBreakdowns && (
        <div className="p-2.5 rounded-lg bg-[#EAF1FF]/70 border border-[#C7DAFC]">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#2864DD] mb-1.5">
            Kids&apos; Wear Internal Demographic Split
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            {[
              ['Boys', zone.demographicBreakdowns.boys],
              ['Girls', zone.demographicBreakdowns.girls],
              ['Baby', zone.demographicBreakdowns.baby],
            ].map(([lbl, cnt]) => (
              <div key={lbl} className="px-2 py-1 rounded bg-white border border-[#E5EAF1] text-center">
                <div className="text-[10px] text-[#718096]">{lbl}</div>
                <div className="font-bold text-[#172B4D] tabular-nums">{Number(cnt || 0).toLocaleString()}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Popular Colours & Sizes */}
      {(popularColors.length > 0 || popularSizes.length > 0) && (
        <div className="space-y-2 pt-1 border-t border-[#E2E8F0]">
          {popularColors.length > 0 && (
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B] mb-1">
                Popular Colours
              </div>
              <div className="flex flex-wrap gap-1.5">
                {popularColors.map((c) => (
                  <span
                    key={c.label}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[#E2E8F0] bg-white text-[11px] text-[#0F172A]"
                  >
                    <span className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1]" style={{ backgroundColor: getColourSwatch(c.label).hex }} />
                    <span>{c.label}</span>
                    <span className="text-[#64748B] font-mono">({c.sessions})</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {popularSizes.length > 0 && (
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B] mb-1">
                Popular Sizes
              </div>
              <div className="flex flex-wrap gap-1.5">
                {popularSizes.map((s) => (
                  <span key={s.label} className="px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-semibold text-[#0F172A]">
                    {s.label} <span className="font-normal text-[#64748B]">({s.sessions})</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Category Performance */}
      {categoryPerf.length > 0 && (
        <div className="pt-1 border-t border-[#E2E8F0]">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B] mb-1.5">
            Category Performance
          </div>
          <div className="space-y-1">
            {categoryPerf.map((cat) => (
              <div key={cat.label} className="flex items-center justify-between text-[11.5px]">
                <span className="text-[#334155] truncate">{cat.label}</span>
                <span className="font-mono text-[#0F172A] font-semibold">{cat.sessions} ({cat.avg_duration_sec}s)</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Interacted Products */}
      <div className="pt-1 border-t border-[#E2E8F0]">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B]">
            Most-Interacted Products
          </span>
          {onNavigateCatalog && (
            <button
              type="button"
              onClick={() => onNavigateCatalog(zone.department)}
              className="text-[11px] text-[#2563EB] hover:underline font-medium cursor-pointer"
            >
              Open Catalogue ↗
            </button>
          )}
        </div>
        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
          {topProducts.map((p) => (
            <div key={p.sku} className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onSelectGarmentEpc(p.sku)}
                className="text-left min-w-0 flex-1 cursor-pointer hover:text-[#2563EB]"
              >
                <div className="text-[12px] font-semibold text-[#0F172A] truncate">{p.name}</div>
                <div className="text-[10.5px] text-[#64748B]">
                  {p.category_name} · {p.color || '—'} · {p.size || '—'} · {p.sessions} sess · {p.pos_units_sold || 0} sold
                </div>
              </button>
              {onOpenProductDrawer && p.id && (
                <button
                  type="button"
                  onClick={() => onOpenProductDrawer(p.id)}
                  className="p-1.5 rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#2563EB] cursor-pointer shrink-0"
                  title="Inspect product details"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
          {topProducts.length === 0 && (
            <div className="text-[11.5px] text-[#64748B]">No garment sessions in current filter window.</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ReaderDetailPanel({ reader, allReaders = [], onSelectReader, onOpenConsole }) {
  if (!reader) {
    return (
      <div className="space-y-2">
        <div className="text-[11px] text-[#64748B]">
          Select an RFID ceiling transceiver in the 3D viewport or pick from the fleet below:
        </div>
        {allReaders.map((r) => (
          <button
            key={r.reader_code}
            type="button"
            onClick={() => onSelectReader(r)}
            className="w-full text-left p-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] flex items-center justify-between cursor-pointer"
          >
            <div>
              <div className="text-[12.5px] font-bold text-[#0F172A]">{r.reader_code}</div>
              <div className="text-[11px] text-[#64748B]">{r.primary_zone_code || 'Floor'} · {r.primary_zone_name || r.model}</div>
            </div>
            <StatusBadge status={r.status} label={r.status} />
          </button>
        ))}
      </div>
    );
  }

  const events = reader.recentEvents || [];
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-mono font-bold text-[10.5px]">
            {reader.reader_code}
          </span>
          <h4 className="text-[14px] font-bold text-[#0F172A] mt-1">{reader.name}</h4>
          <div className="text-[11px] text-[#64748B]">
            Assigned Zone: {reader.primary_zone_code || 'Floor'} · {reader.assigned_zone_names || reader.primary_zone_name || 'Multi-zone'}
          </div>
        </div>
        <StatusBadge
          status={reader.status}
          label={reader.is_live_hardware ? 'Live Hardware' : 'Simulation Mode'}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Processed Reads</div>
          <div className="text-[15px] font-bold text-[#0F172A]">
            {Number(reader.processed_reads ?? reader.total_events ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Avg Signal Strength</div>
          <div className="text-[15px] font-bold text-[#0F172A]">
            {reader.avg_rssi != null ? `${reader.avg_rssi} dBm` : '—'}
          </div>
        </div>
      </div>

      <div className="px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[10.5px] text-[#64748B]">
        {reader.coverageNote || 'Coverage rings on the 3D floor are illustrative approximations, not physical RF hardware surveys.'}
      </div>

      {onOpenConsole && (
        <Button variant="secondary" size="sm" icon={ExternalLink} className="w-full" onClick={onOpenConsole}>
          Open Device Page (/rfid/zx-oh)
        </Button>
      )}

      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] mb-1.5">
          Recent Tag Events ({events.length})
        </div>
        <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
          {events.map((ev, i) => (
            <div key={i} className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#0F172A] truncate">{ev.product_name || ev.sku}</span>
                <span className="font-mono text-[10px] text-[#64748B] shrink-0">{formatShortTime(ev.event_timestamp)}</span>
              </div>
              <div className="text-[10px] text-[#475569] mt-0.5 font-mono">
                {ev.tag_epc} · {ev.rssi != null ? `${ev.rssi} dBm` : ''}
              </div>
            </div>
          ))}
          {events.length === 0 && (
            <div className="text-[11.5px] text-[#64748B]">No recent simulated events logged for this reader.</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function TrialRoomDetailPanel({
  trialRooms = [],
  selectedRoom,
  onSelectRoom,
  onChangeRoomStatus,
  onInspectMirror,
  onTrackEpc,
}) {
  const active = selectedRoom || trialRooms[0] || null;
  if (!active) return null;

  const mirror = active.connectedMirror;
  const statusList = ['Available', 'Occupied', 'Cleaning / Reset', 'Offline'];
  const statusBadgeType =
    active.status === 'Occupied'
      ? 'warning'
      : active.status === 'Offline'
        ? 'offline'
        : active.status === 'Cleaning / Reset'
          ? 'info'
          : 'online';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {trialRooms.map((rm) => (
          <button
            key={rm.room_code}
            type="button"
            onClick={() => onSelectRoom(rm)}
            className={`p-2 rounded-lg border text-left cursor-pointer ${
              active.room_code === rm.room_code
                ? 'bg-[#EAF1FF] border-[#2864DD] text-[#173F91]'
                : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
            }`}
          >
            <div className="text-[11.5px] font-bold">{rm.room_code}</div>
            <div className="text-[10px] truncate">{rm.status}</div>
          </button>
        ))}
      </div>

      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="px-1.5 py-0.5 rounded bg-[#EAF1FF] text-[#2864DD] font-mono font-bold text-[10.5px]">
            {active.room_code}
          </span>
          <h4 className="text-[14px] font-bold text-[#172B4D] mt-1">{active.name}</h4>
          <div className="text-[11px] text-[#718096]">
            In-Room Device: <strong>{active.mirror_code}</strong> · Simulated Status
          </div>
        </div>
        <StatusBadge status={statusBadgeType} label={active.status} />
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1]">
          <div className="text-[10px] uppercase text-[#718096]">Session Duration</div>
          <div className="text-[14px] font-bold text-[#172B4D]">
            {active.status === 'Occupied' ? `${active.currentDurationSec || active.avgDurationSec}s active` : `${active.avgDurationSec}s avg`}
          </div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1]">
          <div className="text-[10px] uppercase text-[#718096]">Garments Detected</div>
          <div className="text-[14px] font-bold text-[#2864DD]">
            {Number(active.garmentsDetected || 0).toLocaleString()} ({Number(active.totalSessions || 0)} sess)
          </div>
        </div>
      </div>

      {onChangeRoomStatus && (
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#718096] mb-1">Set Room Availability</div>
          <div className="grid grid-cols-2 gap-1">
            {statusList.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onChangeRoomStatus(active.room_code, st)}
                className={`px-2 py-1 rounded text-[10.5px] font-medium border cursor-pointer ${
                  active.status === st
                    ? 'bg-[#2864DD] text-white border-[#2864DD]'
                    : 'bg-white text-[#475569] border-[#E5EAF1] hover:bg-[#EAF1FF]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      )}

      {mirror && (
        <div className="p-2.5 rounded-lg bg-cyan-50/70 border border-cyan-200 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#0E7490]">Connected Smart Mirror: {mirror.mirror_code}</span>
            <button
              type="button"
              onClick={() => onInspectMirror?.(mirror)}
              className="text-[11px] font-semibold text-[#2864DD] hover:underline cursor-pointer"
            >
              Open Mirror ↗
            </button>
          </div>
          <div className="text-[10.5px] text-[#334155]">
            {mirror.total_sessions || 0} sessions · {mirror.size_selections || 0} size selects · {mirror.colour_selections || 0} colour selects
          </div>
        </div>
      )}

      <div>
        <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#718096] mb-1.5">
          Garments & EPC History ({(active.recentSessions || []).length})
        </div>
        <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
          {(active.recentSessions || []).map((s) => (
            <button
              key={s.trial_session_uid}
              type="button"
              onClick={() => onTrackEpc?.(s.tag_epc || s.sku)}
              className="w-full text-left p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] hover:bg-[#EAF1FF] text-[11px] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#172B4D] truncate">{s.product_name || s.sku || 'Garment'}</span>
                <span className="font-mono text-[10px] text-[#718096]">{s.duration_sec}s</span>
              </div>
              <div className="text-[10px] text-[#64748B] font-mono mt-0.5">
                {s.sku} · {s.tag_epc} · {s.department}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BillingDetailPanel({ billing }) {
  if (!billing) return null;
  const rows = billing.checkoutActivity || [];

  return (
    <div className="space-y-3">
      <div className="px-2.5 py-2 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[10.5px] text-emerald-900">
        {billing.note}
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1]">
          <div className="text-[10px] uppercase text-[#718096]">POS Transactions</div>
          <div className="text-[15px] font-bold text-[#172B4D] tabular-nums">{Number(billing.posTransactions || 0).toLocaleString()}</div>
        </div>
        <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200">
          <div className="text-[10px] uppercase text-[#15986B]">Sales Value (INR)</div>
          <div className="text-[15px] font-bold text-[#15986B] tabular-nums">
            ₹{Math.round(Number(billing.salesValueInr || 0)).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1]">
          <div className="text-[10px] uppercase text-[#718096]">Units Sold · Scanned</div>
          <div className="text-[14px] font-bold text-[#2864DD] tabular-nums">
            {Number(billing.unitsSold || 0).toLocaleString()} · {Number(billing.productsScanned || 0)} SKUs
          </div>
        </div>
        <div className="p-2 rounded-lg bg-red-50/70 border border-red-200">
          <div className="text-[10px] uppercase text-[#D64545]">Returns</div>
          <div className="text-[14px] font-bold text-[#D64545] tabular-nums">
            {Number(billing.returnsCount || 0)} (₹{Math.round(Number(billing.returnsValueInr || 0)).toLocaleString('en-IN')})
          </div>
        </div>
      </div>

      <div>
        <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#718096] mb-1.5">
          Recent POS Checkout Activity ({rows.length})
        </div>
        <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
          {rows.map((tx) => (
            <div key={tx.transaction_ref} className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#172B4D] truncate">{tx.product_name || tx.sku}</span>
                <span className={`font-mono font-bold tabular-nums ${tx.transaction_status === 'Returned' ? 'text-[#D64545]' : 'text-[#15986B]'}`}>
                  ₹{Math.abs(Math.round(Number(tx.amount || 0))).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="text-[10px] text-[#64748B] flex items-center justify-between mt-0.5">
                <span>{tx.transaction_ref} · Qty {tx.quantity} · {tx.transaction_status}</span>
                <span>{tx.is_simulated ? 'SIMULATED' : 'LIVE POS'}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SmartMirrorDetailPanel({ mirror, allMirrors = [], onSelectMirror, onMirrorAction, onOpenConsole }) {
  const active = mirror || allMirrors[0] || null;
  if (!active) return null;
  const sessions = active.recentSessions || [];
  const events = active.recentEvents || [];
  const detected = active.latestDetectedProduct;

  return (
    <div className="space-y-3">
      {allMirrors.length > 1 && (
        <div className="grid grid-cols-3 gap-1.5">
          {allMirrors.map((m) => (
            <button
              key={m.mirror_code}
              type="button"
              onClick={() => onSelectMirror(m)}
              className={`p-2 rounded-lg border text-left cursor-pointer ${
                active.mirror_code === m.mirror_code
                  ? 'bg-cyan-50 border-cyan-500 text-[#0E7490]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
              }`}
            >
              <div className="text-[11.5px] font-bold">{m.mirror_code}</div>
              <div className="text-[10px] truncate">{m.parentTrialRoomCode || 'TR'}</div>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="px-1.5 py-0.5 rounded bg-cyan-50 text-[#0E7490] font-mono font-bold text-[10.5px]">
            {active.mirror_code}
          </span>
          <h4 className="text-[14px] font-bold text-[#0F172A] mt-1">Interactive Smart Mirror</h4>
          <div className="text-[11px] text-[#64748B]">
            Parent Room: <strong>{active.parentTrialRoomName || 'Trial Room 01'}</strong> ({active.parentTrialRoomCode || 'TR-01'})
          </div>
        </div>
        <StatusBadge status={active.status || 'simulated'} label="Simulation Mode" />
      </div>

      {detected && (
        <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#0E91B2]">Detected Garment inside Room</div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-bold text-[#172B4D] truncate">{detected.name}</div>
              <div className="text-[10.5px] font-mono text-[#718096]">{detected.sku} · {detected.epc}</div>
              <div className="text-[10.5px] text-[#475569] mt-0.5">
                {detected.color || '—'} · Size {detected.size || '—'} · ₹{Math.round(Number(detected.sellingPriceInr || 0)).toLocaleString('en-IN')}
              </div>
            </div>
          </div>
          {onMirrorAction && (
            <div className="flex flex-wrap gap-1 pt-1">
              {[
                ['SIZE_SELECTED', 'Select Size'],
                ['COLOUR_SELECTED', 'Try Colour'],
                ['SIMILAR_ITEM_VIEWED', 'Similar Items'],
              ].map(([act, lbl]) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => onMirrorAction(active.mirror_code, act, lbl)}
                  className="px-2 py-0.5 rounded border border-cyan-200 bg-white text-[10.5px] font-medium text-[#0E7490] hover:bg-cyan-50 cursor-pointer"
                >
                  + {lbl}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 text-[11.5px]">
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Sessions</div>
          <div className="text-[15px] font-bold text-[#0F172A]">{Number(active.total_sessions || 0).toLocaleString()}</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Interaction Duration</div>
          <div className="text-[15px] font-bold text-[#0F172A]">{Number(active.avg_duration_sec || 0).toFixed(1)}s</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Size Selections</div>
          <div className="text-[13px] font-bold text-[#0F172A]">{Number(active.size_selections || 0).toLocaleString()}</div>
        </div>
        <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="text-[10px] uppercase text-[#64748B]">Colour · Recs</div>
          <div className="text-[13px] font-bold text-[#0F172A]">
            {Number(active.colour_selections || 0)} · {Number(active.recommendation_interactions || 0)}
          </div>
        </div>
      </div>

      {onOpenConsole && (
        <Button variant="secondary" size="sm" icon={ExternalLink} className="w-full" onClick={onOpenConsole}>
          Open Smart Mirror Console
        </Button>
      )}

      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] mb-1.5">
          Mirror Event History ({events.length || sessions.length})
        </div>
        <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
          {(events.length > 0 ? events : sessions).map((ev, idx) => (
            <div key={ev.mirror_event_uid || ev.mirror_session_uid || idx} className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#0F172A] truncate">{ev.event_type || ev.primary_interaction || 'Mirror Event'}</span>
                <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                  {ev.duration_sec ? `${ev.duration_sec}s` : formatShortTime(ev.event_timestamp)}
                </span>
              </div>
              <div className="text-[10px] text-[#475569] mt-0.5 flex items-center justify-between">
                <span className="truncate">{ev.product_name || ev.sku || 'Garment'}</span>
                <span>{ev.event_result || ev.color || 'SIMULATED'}</span>
              </div>
            </div>
          ))}
          {events.length === 0 && sessions.length === 0 && (
            <div className="text-[11.5px] text-[#64748B]">No historical mirror sessions found for this device.</div>
          )}
        </div>
      </div>
    </div>
  );
}
