import React from 'react';
import { Monitor, Radio, Wifi } from 'lucide-react';

const STATUS_STYLES = {
  connected: {
    label: 'Connected',
    pill: 'bg-[#ECFDF5] text-[#15966A] border-[#A7F3D0]',
    dot: 'bg-[#15966A]',
  },
  disconnected: {
    label: 'Disconnected',
    pill: 'bg-[#FEF2F2] text-[#DC4C4C] border-[#FECACA]',
    dot: 'bg-[#DC4C4C]',
  },
  connecting: {
    label: 'Connecting',
    pill: 'bg-[#EAF1FF] text-[#2864DC] border-[#C7DAFC]',
    dot: 'bg-[#2864DC]',
  },
  warning: {
    label: 'Warning',
    pill: 'bg-[#FFFBEB] text-[#B4710E] border-[#FDE68A]',
    dot: 'bg-[#D99020]',
  },
  maintenance: {
    label: 'Inactive',
    pill: 'bg-[#F6F8FC] text-[#718096] border-[#E5EAF1]',
    dot: 'bg-[#718096]',
  },
};

export function normalizeDeviceStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'online' || s === 'connected') return 'connected';
  if (s === 'connecting') return 'connecting';
  if (s === 'warning') return 'warning';
  if (s === 'maintenance' || s === 'inactive') return 'maintenance';
  return 'disconnected';
}

export function DeviceStatusBadge({ status, label = null }) {
  const key = normalizeDeviceStatus(status);
  const cfg = STATUS_STYLES[key] || STATUS_STYLES.disconnected;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${cfg.pill}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dot}`} aria-hidden="true" />
      <span>{label || cfg.label}</span>
    </span>
  );
}

export function ConnectionStatusStrip({
  rfidHardware = 'disconnected',
  network = 'disconnected',
  websocket = 'disconnected',
  smartMirrorDisplay = null,
}) {
  const items = [
    { key: 'rfid', label: 'RFID Hardware', status: rfidHardware, icon: Radio },
    { key: 'network', label: 'Network', status: network, icon: Wifi },
    { key: 'ws', label: 'WebSocket', status: websocket, icon: Radio },
  ];
  if (smartMirrorDisplay !== null && smartMirrorDisplay !== undefined) {
    items.push({ key: 'display', label: 'Smart Mirror Display', status: smartMirrorDisplay, icon: Monitor });
  }

  return (
    <div className="bg-white border border-[#E5EAF1] rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-2 shadow-[0_1px_2px_rgba(23,43,77,0.04)]">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div key={item.key} className="flex items-center gap-2">
            <Icon className="w-3.5 h-3.5 text-[#718096]" aria-hidden="true" />
            <span className="text-[12px] font-medium text-[#718096]">{item.label}:</span>
            <DeviceStatusBadge status={item.status} />
          </div>
        );
      })}
    </div>
  );
}
