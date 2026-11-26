import React, { useCallback, useEffect, useState } from 'react';
import { Info, MapPin, Navigation, RadioTower } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';
import { ChartCard, HorizontalBarChart, VerticalBarChart } from '../components/Charts.jsx';

export default function StoreIntelligencePage({ mode = 'overview' }) {
  const { filters } = useFilters();
  const [data, setData] = useState(null);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedZone, setSelectedZone] = useState(null);
  const [heatmapView, setHeatmapView] = useState('floorplan');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [zoneRes, storeRes] = await Promise.all([
        apiRequest(`/api/analytics/zones${buildQuery(filters)}`),
        apiRequest('/api/catalog/stores'),
      ]);
      setData(zoneRes);
      setStores(storeRes.items || []);
      if (zoneRes.zones?.length) {
        setSelectedZone((prev) => zoneRes.zones.find((z) => z.id === prev?.id) || zoneRes.zones[0]);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function heatColor(ratio) {
    if (ratio >= 0.75) return 'bg-[#1E40AF] text-white border-[#1E40AF]';
    if (ratio >= 0.45) return 'bg-[#2563EB] text-white border-[#2563EB]';
    if (ratio >= 0.2) return 'bg-[#60A5FA] text-white border-[#60A5FA]';
    return 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]';
  }

  const titles = {
    overview: { title: 'Boutique Overview', subtitle: 'Store footprint, reader coverage, and fashion zone engagement performance.' },
    zones: { title: 'Store Zones', subtitle: 'Compare product interaction volume across boutique sections.' },
    'zone-performance': { title: 'Store Zone Performance', subtitle: 'Fashion sessions, engagement duration, and peak hours per section.' },
    heatmap: { title: 'Boutique Zone Heatmap', subtitle: 'Visual engagement intensity across boutique floor zones.' },
    movement: { title: 'Garment Movement Patterns', subtitle: 'Inferred zone-to-zone garment transitions between displays and fitting suites.' },
    layout: { title: 'Store Layout Analytics', subtitle: "Evaluate merchandising layout effectiveness across Men's & Women's displays." },
  }[mode] || { title: 'Store Zone Analytics', subtitle: '' };

  return (
    <div className="space-y-6">
      <SectionTabs section="store_analytics" />
      <PageHeader title={titles.title} subtitle={titles.subtitle} />
      <FilterBar />

      {loading && <LoadingState message="Loading boutique zone intelligence..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <div className="space-y-6">
          {mode === 'overview' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {stores.map((s) => (
                <Card key={s.id} title={s.name} subtitle={`${s.code} • ${s.city}, ${s.country}`}>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[22px] font-semibold text-[#172033]">{s.zone_count}</div>
                      <div className="text-[12px] text-[#64748B]">Zones</div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[22px] font-semibold text-[#2563EB]">{s.reader_count}</div>
                      <div className="text-[12px] text-[#64748B]">Readers</div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[22px] font-semibold text-[#16A34A]">{s.product_count}</div>
                      <div className="text-[12px] text-[#64748B]">Products</div>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {['overview', 'heatmap', 'layout', 'zones', 'zone-performance'].includes(mode) && (
            <Card
              title="Boutique Fashion Engagement Heatmap"
              subtitle={data.layoutNote}
              action={
                <div className="flex items-center gap-3">
                  <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <span>Low</span>
                    <span className="w-3 h-3 rounded bg-[#EFF6FF] border border-[#BFDBFE]" />
                    <span className="w-3 h-3 rounded bg-[#60A5FA]" />
                    <span className="w-3 h-3 rounded bg-[#2563EB]" />
                    <span className="w-3 h-3 rounded bg-[#1E40AF]" />
                    <span>High</span>
                  </div>
                  <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setHeatmapView('floorplan')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${heatmapView === 'floorplan' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                        }`}
                    >
                      Floorplan
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeatmapView('grid')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${heatmapView === 'grid' ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                        }`}
                    >
                      Zone Grid
                    </button>
                  </div>
                </div>
              }
            >
              <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-2.5 mb-5 flex items-center gap-2.5 text-[12px] text-[#172033]">
                <Info className="w-4 h-4 text-[#D97706] shrink-0" />
                <span>
                  Illustrative boutique floorplan scaled by actual fashion product interaction sessions. Click any zone to inspect readers and metrics.
                </span>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8">
                  {heatmapView === 'floorplan' ? (
                    <div className="space-y-5">
                      {Array.from(new Set(data.zones.map((z) => z.store_name))).map((storeName) => {
                        const storeZones = data.zones.filter((z) => z.store_name === storeName);
                        return (
                          <div key={storeName} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-[12px] font-semibold text-[#172033]">{storeName} — Illustrative Floor Layout</span>
                              <span className="text-[11px] text-[#64748B]">{storeZones.length} active zones</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 auto-rows-[minmax(108px,auto)]">
                              {storeZones.map((z) => (
                                <button
                                  key={z.id}
                                  type="button"
                                  onClick={() => setSelectedZone(z)}
                                  style={{
                                    gridColumn: z.layout_w ? `span ${Math.min(6, Math.max(2, z.layout_w))}` : 'span 2',
                                  }}
                                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${heatColor(z.intensityRatio)} ${selectedZone?.id === z.id ? 'ring-2 ring-offset-2 ring-[#2563EB] shadow-md' : 'hover:opacity-95'
                                    }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-mono uppercase opacity-80">{z.code}</span>
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/10">
                                      {z.engagementSharePct}%
                                    </span>
                                  </div>
                                  <div className="my-1">
                                    <div className="text-[13px] font-semibold leading-snug">{z.name}</div>
                                    <div className="text-[10px] opacity-80 capitalize">{z.zone_type?.replace('_', ' ')}</div>
                                  </div>
                                  <div className="pt-2 border-t border-current/15 flex items-center justify-between text-[11px]">
                                    <span>{z.sessions} sessions</span>
                                    <span>{z.avg_duration_sec}s avg</span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {data.zones.map((z) => (
                        <button
                          key={z.id}
                          type="button"
                          onClick={() => setSelectedZone(z)}
                          className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${heatColor(z.intensityRatio)} ${selectedZone?.id === z.id ? 'ring-2 ring-offset-2 ring-[#2563EB] shadow-md' : 'hover:opacity-95'
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono uppercase opacity-80">{z.code}</span>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-black/10">
                              {z.engagementSharePct}% share
                            </span>
                          </div>
                          <div className="text-[14px] font-semibold mt-2 leading-snug">{z.name}</div>
                          <div className="text-[11px] opacity-80 mt-0.5">{z.store_name}</div>
                          <div className="mt-4 pt-2.5 border-t border-current/15 flex items-center justify-between text-[12px]">
                            <span>{z.sessions} sessions</span>
                            <span>{z.avg_duration_sec}s avg</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="xl:col-span-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-5">
                  {selectedZone ? (
                    <div className="space-y-4">
                      <div className="flex items-center gap-2 text-[#172033]">
                        <MapPin className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <h4 className="text-[15px] font-semibold">{selectedZone.name}</h4>
                      </div>
                      <p className="text-[12px] text-[#64748B]">{selectedZone.description || 'Boutique zone analytics summary'}</p>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Fashion Sessions</span>
                          <span className="text-[18px] font-semibold text-[#172033]">{selectedZone.sessions}</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Per Active Hr</span>
                          <span className="text-[18px] font-semibold text-[#16A34A]">{selectedZone.sessionsPerActiveHour}</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Avg Duration</span>
                          <span className="text-[18px] font-semibold text-[#172033]">{selectedZone.avg_duration_sec}s</span>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                          <span className="text-[11px] text-[#64748B] block">Peak Hour</span>
                          <span className="text-[14px] font-semibold text-[#2563EB] mt-1 block">{selectedZone.peakHour}</span>
                        </div>
                      </div>
                      <div>
                        <h5 className="text-[12px] font-semibold text-[#172033] mb-2 flex items-center gap-1.5">
                          <RadioTower className="w-3.5 h-3.5 text-[#64748B]" /> Associated Readers ({selectedZone.readers?.length || 0})
                        </h5>
                        <div className="space-y-1.5">
                          {selectedZone.readers?.map((r) => (
                            <div key={r.id} className="bg-white px-3 py-2 rounded-lg border border-[#E2E8F0] flex items-center justify-between text-[12px]">
                              <span className="font-mono font-semibold text-[#172033]">{r.reader_code}</span>
                              <StatusBadge status={r.status} />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[13px] text-[#64748B]">Select any zone tile to inspect readers and metrics.</p>
                  )}
                </div>
              </div>
            </Card>
          )}

          {['overview', 'zone-performance', 'zones', 'layout'].includes(mode) && (
            <div className="space-y-6">
              <ChartCard
                title="Engagement by Store Zone"
                subtitle="Qualified fashion sessions and average engagement duration per section"
                exportLabels={data.zones.map((z) => z.name)}
                exportDatasets={[
                  { label: 'Sessions', data: data.zones.map((z) => z.sessions) },
                  { label: 'Avg Duration (s)', data: data.zones.map((z) => z.avg_duration_sec) },
                ]}
              >
                {data.zones.length > 5 ? (
                  <HorizontalBarChart
                    labels={data.zones.map((z) => z.name)}
                    values={data.zones.map((z) => z.sessions)}
                    label="Sessions"
                    multiColor
                    height={Math.max(260, data.zones.length * 36)}
                    onBarClick={(idx) => {
                      if (data.zones[idx]) setSelectedZone(data.zones[idx]);
                    }}
                  />
                ) : (
                  <VerticalBarChart
                    labels={data.zones.map((z) => z.name)}
                    yLabel="Sessions / Seconds"
                    datasets={[
                      { label: 'Sessions', data: data.zones.map((z) => z.sessions), color: '#0D9488' },
                      { label: 'Avg Duration (s)', data: data.zones.map((z) => z.avg_duration_sec), color: '#F59E0B' },
                    ]}
                  />
                )}
              </ChartCard>

              <Card title="Zone Metrics Table" subtitle="Engagement share and peak fashion shopping windows">
                <DataTable
                  rows={data.zones}
                  columns={[
                    { key: 'code', label: 'Code', render: (z) => <span className="font-mono text-[12px]">{z.code}</span> },
                    { key: 'name', label: 'Zone Name', sortable: true, render: (z) => <span className="font-medium text-[#172033]">{z.name}</span> },
                    { key: 'store_name', label: 'Boutique', sortable: true },
                    { key: 'reader_count', label: 'Readers', align: 'right', sortable: true },
                    { key: 'sessions', label: 'Sessions', align: 'right', sortable: true, render: (z) => <span className="font-semibold text-[#2563EB]">{z.sessions}</span> },
                    { key: 'avg_duration_sec', label: 'Avg Duration', align: 'right', sortable: true, render: (z) => `${z.avg_duration_sec}s` },
                    { key: 'engagementSharePct', label: 'Share', align: 'right', sortable: true, render: (z) => `${z.engagementSharePct}%` },
                    { key: 'peakHour', label: 'Peak Hour' },
                  ]}
                />
              </Card>
            </div>
          )}

          {['overview', 'movement'].includes(mode) && (
            <Card
              title="Inferred Garment Zone Transitions"
              subtitle="Recorded when the same product RFID tag moves between zones (e.g., display rack to fitting suite)"
            >
              <DataTable
                rows={data.transitions}
                emptyTitle="No zone transitions recorded"
                emptyDescription="Cross-zone movement appears when tagged garments move between adjacent reader zones."
                columns={[
                  { key: 'store_name', label: 'Boutique', sortable: true },
                  { key: 'from_zone', label: 'Origin Zone', render: (t) => <span className="font-medium">{t.from_zone}</span> },
                  { key: 'arrow', label: '', render: () => <Navigation className="w-3.5 h-3.5 text-[#2563EB] rotate-90" /> },
                  { key: 'to_zone', label: 'Destination Zone', render: (t) => <span className="font-semibold text-[#172033]">{t.to_zone}</span> },
                  { key: 'transition_count', label: 'Transitions', align: 'right', sortable: true, render: (t) => <span className="font-semibold text-[#16A34A]">{t.transition_count}</span> },
                ]}
              />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
