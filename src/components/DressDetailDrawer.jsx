import React, { useEffect, useState } from 'react';
import { Clock, Layers, MapPin, Radio, Repeat, Shirt } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Drawer, EmptyState, ErrorState, LoadingState, StatusBadge } from './ui.jsx';
import { HOUR_DAYPART_COLOR, TrendLineChart, VerticalBarChart } from './Charts.jsx';

export default function DressDetailDrawer({ productId, onClose }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!productId) {
      setDetail(null);
      setError('');
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    apiRequest(`/api/catalog/products/${productId}`)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [productId]);

  const summary = detail?.summary || { total_sessions: 0, total_detections: 0, avg_duration_sec: 0, max_duration_sec: 0 };
  const repeatCount = Math.max(0, (summary.total_sessions || 0) - 1);
  const p = detail?.product;
  const safeImg = p?.image_url && !(p.department === 'men' && (p.image_url.includes('/images/dresses/') || p.image_url.includes('/wmn-'))) && !(p.department === 'women' && p.image_url.includes('/men-')) ? p.image_url : null;

  return (
    <Drawer
      open={Boolean(productId)}
      onClose={onClose}
      title={p?.name || 'Product Analytics'}
      subtitle={p ? `${p.sku} • ${p.department === 'men' ? "Men's Wear" : "Women's Wear"} • ${p.category_name || p.subcategory || 'Fashion'}` : 'Loading SKU telemetry...'}
      width="max-w-2xl"
    >
      {loading && <LoadingState message="Loading product interaction analytics..." />}
      {!loading && error && <ErrorState message={error} />}
      {!loading && !error && detail && p && (
        <div className="space-y-6 text-[13px]">
          {/* Studio Product Header */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
            {safeImg ? (
              <img
                src={safeImg}
                alt={p.name}
                className="w-28 h-28 rounded-xl object-contain border border-[#E2E8F0] bg-white p-1.5 shrink-0"
              />
            ) : (
              <div className="w-28 h-28 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                <Shirt className="w-9 h-9" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#2563EB]">
                  {p.sku}
                </span>
                <StatusBadge
                  status={p.department === 'men' ? 'info' : 'success'}
                  label={p.department === 'men' ? "Men's Wear" : "Women's Wear"}
                />
                {p.category_name && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#172033] font-medium">
                    {p.category_name}
                  </span>
                )}
                {(p.size || p.dress_size) && (
                  <StatusBadge status="info" label={`Size ${p.size || p.dress_size}`} />
                )}
                {(p.color || p.dress_color) && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#64748B]">
                    {p.color || p.dress_color}
                  </span>
                )}
              </div>
              <h4 className="text-[16px] font-semibold text-[#172033] leading-snug">{p.name}</h4>
              <p className="text-[12px] text-[#64748B] leading-relaxed">
                {p.description || `${p.subcategory || p.category_name || 'Fashion SKU'} stocked at ${p.store_name || 'Boutique'}.`}
              </p>
              <div className="text-[12px] text-[#64748B] flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
                {p.brand && <span>Brand: <strong className="text-[#172033]">{p.brand}</strong></span>}
                {p.material && <span>Material: <strong className="text-[#172033]">{p.material}</strong></span>}
                {p.available_sizes && <span>Sizes: <strong className="text-[#172033]">{p.available_sizes}</strong></span>}
                <span>Boutique: <strong className="text-[#172033]">{p.store_name || '-'}</strong></span>
                <span>Zone: <strong className="text-[#172033]">{p.default_zone_name || '-'}</strong></span>
                <span>Price: <strong className="text-[#2563EB]">${Number(p.unit_price || 0).toFixed(2)}</strong></span>
              </div>
            </div>
          </div>

          {/* Key Product Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <Layers className="w-3.5 h-3.5 text-[#2563EB]" /> Total Sessions
              </div>
              <div className="text-[20px] font-semibold text-[#172033] mt-1 tabular-nums">{summary.total_sessions}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <Clock className="w-3.5 h-3.5 text-[#2563EB]" /> Avg Duration
              </div>
              <div className="text-[20px] font-semibold text-[#172033] mt-1 tabular-nums">{summary.avg_duration_sec}s</div>
            </div>
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <Repeat className="w-3.5 h-3.5 text-[#2563EB]" /> Repeat Pickups
              </div>
              <div className="text-[20px] font-semibold text-[#2563EB] mt-1 tabular-nums">{repeatCount}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <Radio className="w-3.5 h-3.5 text-[#2563EB]" /> RFID Reads
              </div>
              <div className="text-[20px] font-semibold text-[#172033] mt-1 tabular-nums">{summary.total_detections}</div>
            </div>
          </div>

          {/* Daily Trend */}
          <div className="p-4 rounded-xl border border-[#E2E8F0] bg-white">
            <h4 className="text-[13px] font-semibold text-[#172033] mb-3">Product Interaction Trend</h4>
            <TrendLineChart
              labels={(detail.history || []).map((h) => h.date)}
              yLabel="Sessions"
              height={185}
              datasets={[{ label: 'Product Sessions', data: (detail.history || []).map((h) => h.sessions), color: '#0D9488', fill: true }]}
            />
          </div>

          {/* Hourly Interaction Distribution */}
          {detail.hourly && (
            <div className="p-4 rounded-xl border border-[#E2E8F0] bg-white">
              <h4 className="text-[13px] font-semibold text-[#172033] mb-3">Hourly Interaction Distribution (UTC)</h4>
              <VerticalBarChart
                labels={detail.hourly.map((h) => h.label)}
                yLabel="Sessions"
                height={175}
                datasets={[
                  {
                    label: 'Hourly Sessions',
                    data: detail.hourly.map((h) => h.sessions),
                    colors: detail.hourly.map((h) => HOUR_DAYPART_COLOR(h.hour)),
                  },
                ]}
              />
            </div>
          )}

          {/* Store Zone Performance */}
          <div>
            <h4 className="text-[13px] font-semibold text-[#172033] mb-2 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#2563EB]" /> Store Zone Performance
            </h4>
            {!detail.byZone?.length ? (
              <EmptyState title="No zone telemetry recorded" description="This product has no zone-mapped sessions yet." />
            ) : (
              <div className="space-y-2">
                {detail.byZone.map((z) => (
                  <div key={z.zone_name} className="p-3 rounded-xl border border-[#E2E8F0] bg-white flex items-center justify-between">
                    <span className="font-medium text-[#172033]">{z.zone_name}</span>
                    <span className="text-[12px] text-[#64748B]">
                      <strong className="text-[#2563EB]">{z.sessions}</strong> sessions • {z.avg_duration_sec}s avg
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Assigned RFID Tags */}
          <div>
            <h4 className="text-[13px] font-semibold text-[#172033] mb-2">
              Assigned RFID Tags ({detail.tags?.length || 0})
            </h4>
            <div className="flex flex-wrap gap-2">
              {(detail.tags || []).map((t) => (
                <div key={t.id} className="px-3 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center gap-2 text-[12px]">
                  <span className="font-mono font-semibold text-[#172033]">{t.epc}</span>
                  <StatusBadge status={t.status} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
