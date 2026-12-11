import React, { useState } from 'react';
import { Compass, Maximize2, Minimize2 } from 'lucide-react';

const STORE_HALF = 8.4; // 16.8m × 16.8m ground footprint (-8.4 to +8.4)
const SVG_SIZE = 188;

function worldToMini(val) {
  return ((val + STORE_HALF) / (STORE_HALF * 2)) * SVG_SIZE;
}

export default function Store2DMiniMap({
  zones = [],
  zoneCoordsMap = {},
  viewMode = 'default',
  selectedZoneId = null,
  selectedDepartment = '',
  cameraPose = { x: 0, z: 17.8, yaw: 0 },
  onFlyToZone,
}) {
  const [collapsed, setCollapsed] = useState(false);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className="bg-white/95 backdrop-blur-sm text-[#0F172A] border border-[#E2E8F0] rounded-lg px-2.5 py-1.5 text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-sm hover:bg-[#EFF6FF] hover:text-[#2563EB] cursor-pointer"
        title="Expand 2D Floor Plan"
      >
        <Compass className="w-3.5 h-3.5 text-[#2563EB]" />
        <span>Floor Map</span>
        <Maximize2 className="w-3 h-3 text-[#64748B]" />
      </button>
    );
  }

  const camX = Math.max(4, Math.min(SVG_SIZE - 4, worldToMini(cameraPose.x)));
  const camY = Math.max(4, Math.min(SVG_SIZE - 4, worldToMini(cameraPose.z)));
  const yawDeg = (cameraPose.yaw * 180) / Math.PI;
  const zoneByCode = new Map(zones.map((z) => [String(z.code).toUpperCase(), z]));
  const maxSessions = Math.max(1, ...zones.map((z) => Number(z.sessions || 0)));

  return (
    <div className="bg-white/95 backdrop-blur-sm border border-[#E2E8F0] rounded-xl p-2 shadow-sm text-[#0F172A] select-none w-[204px]">
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wide text-[#1E3A8A] uppercase">
          <Compass className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>2D Floor Plan</span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className="text-[#64748B] hover:text-[#0F172A] p-0.5 rounded cursor-pointer"
          title="Minimize Floor Plan"
        >
          <Minimize2 className="w-3 h-3" />
        </button>
      </div>

      <svg
        viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
        className="w-full h-auto rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]"
      >
        <rect x={2} y={2} width={SVG_SIZE - 4} height={SVG_SIZE - 4} fill="none" stroke="#CBD5E1" strokeWidth="1.2" rx="4" />

        {/* Back-of-House Divider */}
        <line
          x1={2}
          y1={worldToMini(-3.85)}
          x2={SVG_SIZE - 2}
          y2={worldToMini(-3.85)}
          stroke="#CBD5E1"
          strokeDasharray="3 2"
          strokeWidth="1"
        />

        {Object.entries(zoneCoordsMap).map(([code, layout]) => {
          const z = zoneByCode.get(code) || { id: code, code, name: layout.shortLabel, sessions: 0 };
          const x = worldToMini(layout.x - layout.w / 2);
          const y = worldToMini(layout.z - layout.d / 2);
          const w = (layout.w / (STORE_HALF * 2)) * SVG_SIZE;
          const h = (layout.d / (STORE_HALF * 2)) * SVG_SIZE;

          const ratio = Math.min(1, Number(z.sessions || 0) / maxSessions);
          const isSelected =
            (selectedZoneId && String(selectedZoneId) === String(z.id)) ||
            (selectedDepartment && selectedDepartment === layout.dept);
          const fill = viewMode === 'heatmap'
            ? (ratio >= 0.78 ? '#EF4444' : ratio >= 0.48 ? '#F59E0B' : '#2563EB')
            : isSelected
              ? '#2563EB'
              : '#94A3B8';

          return (
            <g key={code} onClick={() => onFlyToZone?.(z)} className="cursor-pointer">
              <rect
                x={x}
                y={y}
                width={Math.max(12, w)}
                height={Math.max(10, h)}
                rx="2.5"
                fill={fill}
                fillOpacity={isSelected ? 0.35 : 0.16}
                stroke={isSelected ? '#1E3A8A' : '#64748B'}
                strokeWidth={isSelected ? 1.5 : 0.8}
              />
              <text
                x={x + Math.max(12, w) / 2}
                y={y + Math.max(10, h) / 2 + 2.5}
                textAnchor="middle"
                fill="#0F172A"
                fontSize="7"
                fontWeight="700"
                fontFamily="monospace"
              >
                {code}
              </text>
            </g>
          );
        })}

        {/* Camera Frustum Indicator */}
        <g transform={`translate(${camX}, ${camY}) rotate(${yawDeg})`}>
          <polygon points="0,0 -14,-24 14,-24" fill="rgba(37, 99, 235, 0.22)" />
          <circle r="3.5" fill="#2563EB" stroke="#FFFFFF" strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
}
