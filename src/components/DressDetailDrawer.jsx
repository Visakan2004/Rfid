import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Layers, MapPin, Radio, Repeat, Shirt, Upload } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Drawer, EmptyState, ErrorState, LoadingState, StatusBadge } from './ui.jsx';
import { ANALYTICS_COLORS, HOUR_DAYPART_COLOR, TrendLineChart, VerticalBarChart } from './Charts.jsx';
import { DEPARTMENT_LABELS, getColourSwatch } from '../utils/catalogueTaxonomy.js';

export default function DressDetailDrawer({ productId, onClose, allowImageUpload = false, onImageUploaded = null }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);

  const loadDetail = useCallback(() => {
    if (!productId) {
      setDetail(null);
      setError('');
      return () => {};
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

  useEffect(() => loadDetail(), [loadDetail]);

  async function handleImageUpload(file) {
    if (!file || !productId) return;
    setUploading(true);
    const fd = new FormData();
    fd.append('image', file);
    try {
      await apiRequest(`/api/catalog/products/${productId}/image`, { method: 'POST', body: fd });
      loadDetail();
      if (onImageUploaded) onImageUploaded();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  const summary = detail?.summary || { total_sessions: 0, total_detections: 0, avg_duration_sec: 0, max_duration_sec: 0 };
  const repeatCount = Math.max(0, (summary.total_sessions || 0) - 1);
  const p = detail?.product;
  const safeImg = p?.image_url && !(p.department === 'men' && (p.image_url.includes('/images/dresses/') || p.image_url.includes('/wmn-'))) && !(p.department === 'women' && p.image_url.includes('/men-')) ? p.image_url : null;
  const deptLabel = DEPARTMENT_LABELS[p?.department] || p?.department || 'StyleHub Apparel';
  const swatch = getColourSwatch(p?.color || p?.dress_color);
  const sellingInr = Math.round(Number(p?.effective_price_inr || p?.selling_price_inr || p?.price_inr || (p?.currency === 'USD' ? Number(p?.unit_price || 0) * 84 : p?.unit_price) || 0));
  const mrpInr = Math.round(Number(p?.mrp_inr && p.mrp_inr >= sellingInr ? p.mrp_inr : sellingInr));

  return (
    <Drawer
      open={Boolean(productId)}
      onClose={onClose}
      title={p?.name || 'Product Details'}
      subtitle={p ? `${p.sku} • ${deptLabel} • ${p.category_name || p.subcategory || 'Fashion'}` : 'Loading product details...'}
      width="max-w-2xl"
    >
      {loading && <LoadingState message="Loading product details and RFID history..." />}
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
              <div className="w-28 h-28 rounded-xl bg-[#EFF6FF] text-[#1E3A8A] flex items-center justify-center shrink-0">
                <Shirt className="w-9 h-9" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#1E3A8A]">
                  {p.sku}
                </span>
                <StatusBadge status="info" label={deptLabel} />
                {p.category_name && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#172033] font-medium">
                    {p.category_name}
                  </span>
                )}
                {p.subcategory && p.subcategory !== p.category_name && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#475569]">
                    {p.subcategory}
                  </span>
                )}
              </div>
              <h4 className="text-[16px] font-semibold text-[#172033] leading-snug">{p.name}</h4>
              <p className="text-[12px] text-[#64748B] leading-relaxed">
                {p.description || `${p.category_name || 'Apparel'} (${p.subcategory || p.style || 'StyleHub'}) stocked at ${p.store_name || 'StyleHub Fashion Store'}.`}
              </p>
              {allowImageUpload && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] hover:border-[#2563EB] text-[12px] font-medium text-[#2563EB] cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Replace Product Photo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => handleImageUpload(e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
          </div>

          {/* Core Product Specifications Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Colour</span>
              <div className="flex items-center gap-2 mt-0.5 font-medium text-[#172033]">
                <span
                  className="w-3.5 h-3.5 rounded-full shrink-0 border"
                  style={{ backgroundColor: swatch.hex, borderColor: swatch.border || 'rgba(15,23,42,0.18)' }}
                />
                <span>{p.color || p.dress_color || '-'}</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Size &amp; Range</span>
              <span className="font-medium text-[#172033] block mt-0.5">{p.size || p.dress_size || '-'}</span>
              {p.available_sizes && (
                <span className="text-[11px] text-[#64748B] block truncate" title={p.available_sizes}>All: {p.available_sizes}</span>
              )}
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Fabric &amp; Pattern</span>
              <span className="font-medium text-[#172033] block mt-0.5 truncate" title={p.fabric_display || p.fabric || p.material}>
                {p.fabric_display || p.fabric || p.material || 'Cotton Blend'}
              </span>
              <span className="text-[11px] text-[#64748B] block">{p.pattern || 'Solid'}</span>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">MRP &amp; Selling Price</span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-semibold text-[#1E3A8A]">₹{sellingInr.toLocaleString('en-IN')}</span>
                {mrpInr > sellingInr && (
                  <span className="text-[11px] text-[#94A3B8] line-through">₹{mrpInr.toLocaleString('en-IN')}</span>
                )}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Stock Quantity</span>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="font-semibold text-[#172033] tabular-nums">{p.stock_qty ?? 0} units</span>
                <StatusBadge
                  status={p.stock_status === 'out_of_stock' ? 'offline' : p.stock_status === 'low_stock' ? 'warning' : 'online'}
                  label={p.stock_status === 'out_of_stock' ? 'Out' : p.stock_status === 'low_stock' ? 'Low' : 'In Stock'}
                />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E2E8F0]">
              <span className="text-[11px] text-[#64748B] block">Store &amp; Zone</span>
              <span className="font-medium text-[#172033] block mt-0.5 truncate">{p.store_name || 'StyleHub Fashion Store'}</span>
              <span className="text-[11px] text-[#64748B] block">{p.default_zone_name || 'Main Display Floor'}</span>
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
              datasets={[{ label: 'Product Sessions', data: (detail.history || []).map((h) => h.sessions), color: ANALYTICS_COLORS.primary, fill: true }]}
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

          {/* Product Variants (when available) */}
          {Array.isArray(detail.variants) && detail.variants.length > 0 && (
            <div>
              <h4 className="text-[13px] font-semibold text-[#172033] mb-2">
                Variant SKUs ({detail.variants.length})
              </h4>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl bg-white">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] bg-[#F8FAFC]">
                      <th className="py-2 px-3 font-semibold">SKU</th>
                      <th className="py-2 px-3 font-semibold">Colour</th>
                      <th className="py-2 px-3 font-semibold">Size</th>
                      <th className="py-2 px-3 font-semibold text-right">Stock</th>
                      <th className="py-2 px-3 font-semibold text-right">Price (INR)</th>
                      <th className="py-2 px-3 font-semibold">EPCs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {detail.variants.map((v) => {
                      const vSwatch = getColourSwatch(v.color);
                      return (
                        <tr key={v.id}>
                          <td className="py-1.5 px-3 font-mono text-[11px] text-[#172033]">{v.sku}</td>
                          <td className="py-1.5 px-3">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full border shrink-0"
                                style={{ backgroundColor: vSwatch.hex, borderColor: vSwatch.border || 'rgba(15,23,42,0.18)' }}
                              />
                              <span>{v.color}</span>
                            </span>
                          </td>
                          <td className="py-1.5 px-3">{v.size}</td>
                          <td className="py-1.5 px-3 text-right tabular-nums">{v.store_stock_qty}</td>
                          <td className="py-1.5 px-3 text-right tabular-nums">₹{Number(v.selling_price_inr || 0).toLocaleString('en-IN')}</td>
                          <td className="py-1.5 px-3 font-mono text-[10.5px] text-[#64748B]">{v.tag_epcs || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Assigned Hardware RC522 UID */}
          <div>
            <h4 className="text-[13px] font-semibold text-[#172033] mb-2">
              Hardware RC522 RFID Tag (HF UID)
            </h4>
            {!product.hardware_uid ? (
              <p className="text-[12px] text-[#64748B] p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                No RC522 hardware RFID UID assigned to this product yet.
              </p>
            ) : (
              <div className="px-3 py-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] inline-flex items-center gap-2 text-[12px]">
                <span className="font-mono font-semibold text-[#065F46]">{product.hardware_uid}</span>
                {product.hardware_uid_device_id && (
                  <span className="text-[11px] text-[#047857]">{product.hardware_uid_device_id}</span>
                )}
                <StatusBadge status="online" label="Registered" />
              </div>
            )}
          </div>

          {/* Assigned RFID Tags */}
          <div>
            <h4 className="text-[13px] font-semibold text-[#172033] mb-2">
              Assigned RFID EPCs ({detail.tags?.length || 0})
            </h4>
            {!detail.tags?.length ? (
              <p className="text-[12px] text-[#64748B] p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                No active RFID EPC tags linked to this style yet.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {(detail.tags || []).map((t) => (
                  <div key={t.id} className="px-3 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center gap-2 text-[12px]">
                    <span className="font-mono font-semibold text-[#172033]">{t.epc}</span>
                    {t.zone_name && <span className="text-[11px] text-[#64748B]">{t.zone_name}</span>}
                    <StatusBadge status={t.status} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Interaction Sessions */}
          {Array.isArray(detail.recentSessions) && detail.recentSessions.length > 0 && (
            <div>
              <h4 className="text-[13px] font-semibold text-[#172033] mb-2">
                Recent Interaction History ({detail.recentSessions.length})
              </h4>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl bg-white">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] bg-[#F8FAFC]">
                      <th className="py-2 px-3 font-semibold">Date &amp; Time</th>
                      <th className="py-2 px-3 font-semibold">Zone</th>
                      <th className="py-2 px-3 font-semibold">Outcome</th>
                      <th className="py-2 px-3 font-semibold text-right">Duration</th>
                      <th className="py-2 px-3 font-semibold text-right">Reads</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {detail.recentSessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-1.5 px-3 text-[#475569] tabular-nums">{s.first_detected_at?.slice(0, 16).replace('T', ' ')}</td>
                        <td className="py-1.5 px-3 font-medium text-[#172033]">{s.zone_name || '-'}</td>
                        <td className="py-1.5 px-3">
                          <StatusBadge status={s.classification === 'SOLD' ? 'online' : s.classification === 'TRIED' ? 'info' : 'default'} label={s.classification} />
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums">{s.duration_sec}s</td>
                        <td className="py-1.5 px-3 text-right tabular-nums">{s.detection_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
