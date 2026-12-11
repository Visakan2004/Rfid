import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  HelpCircle,
  Info,
  Loader2,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon: Icon = null,
  children,
  className = '',
  disabled,
  type = 'button',
  ...props
}) {
  const variants = {
    primary: 'bg-[#2864DC] text-white hover:bg-[#1E52BA] active:bg-[#18449D] border border-transparent shadow-xs',
    secondary: 'bg-white text-[#2864DC] hover:bg-[#EAF1FF] active:bg-[#DCE8FF] border border-[#E5EAF1] hover:border-[#2864DC]',
    tertiary: 'bg-[#F6F8FC] text-[#172B4D] hover:bg-[#EAF1FF] hover:text-[#2864DC] border border-[#E5EAF1] hover:border-[#C7DAFC]',
    destructive: 'bg-[#FEF2F2] text-[#DC4C4C] hover:bg-[#FEE2E2] active:bg-[#FECACA] border border-[#FECACA]',
    ghost: 'bg-transparent text-[#718096] hover:text-[#2864DC] hover:bg-[#EAF1FF] border border-transparent',
  };

  const sizes = {
    sm: 'h-8 px-3 text-[12px] rounded-lg gap-1.5',
    md: 'h-9 px-3.5 text-[13px] rounded-lg gap-2',
    lg: 'h-10 px-4 text-[14px] rounded-lg gap-2',
    icon: 'h-8 w-8 p-0 rounded-lg justify-center',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2864DC]/35 ${variants[variant] || variants.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : Icon ? <Icon className="w-4 h-4 shrink-0" /> : null}
      {children}
    </button>
  );
}

export function StatusBadge({ status, label }) {
  const s = String(status || '').toLowerCase();
  let cls = 'bg-[#F6F8FC] text-[#718096] border-[#E5EAF1]';
  let dotCls = 'bg-[#718096]';

  if (['online', 'active', 'processed', 'success', 'connected', 'long', 'assigned', 'sold', 'running', 'confirmed', 'verified'].includes(s)) {
    cls = 'bg-[#ECFDF5] text-[#15966A] border-[#A7F3D0]';
    dotCls = 'bg-[#15966A]';
  } else if (['warning', 'medium', 'unmapped_tag', 'unmapped_reader', 'duplicate', 'paused', 'inferred', 'connecting', 'returned', 'pending'].includes(s)) {
    cls = 'bg-[#FFFBEB] text-[#B4710E] border-[#FDE68A]';
    dotCls = 'bg-[#D99020]';
  } else if (['offline', 'disconnected', 'error', 'locked', 'rejected', 'retired', 'lost', 'stopped'].includes(s)) {
    cls = 'bg-[#FEF2F2] text-[#DC4C4C] border-[#FECACA]';
    dotCls = 'bg-[#DC4C4C]';
  } else if (['info', 'short', 'blue', 'dress', 'simulated', 'tried'].includes(s)) {
    cls = 'bg-[#EAF1FF] text-[#2864DC] border-[#C7DAFC]';
    dotCls = 'bg-[#2864DC]';
  } else if (['inactive', 'unknown', 'unclassified', 'neutral'].includes(s)) {
    cls = 'bg-[#F6F8FC] text-[#718096] border-[#E5EAF1]';
    dotCls = 'bg-[#718096]';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} aria-hidden="true" />
      <span>{label || status}</span>
    </span>
  );
}

export function Card({ title, subtitle, action, children, className = '', noPadding = false }) {
  return (
    <section className={`bg-white rounded-xl border border-[#E5EAF1] shadow-[0_1px_2px_rgba(23,43,77,0.04)] transition-colors hover:border-[#D0D9E6] min-w-0 ${className}`}>
      {(title || action) && (
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#EEF2F7] flex flex-wrap items-start justify-between gap-2.5 sm:gap-4">
          <div className="min-w-0 flex-1">
            {title && <h3 className="text-[14px] font-semibold text-[#172B4D] leading-snug">{title}</h3>}
            {subtitle && <p className="text-[12px] text-[#718096] mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0 flex flex-wrap items-center gap-2 max-w-full">{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions = null, badge = null }) {
  return (
    <div className="mb-5 sm:mb-6 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 sm:gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
          <h1 className="text-[20px] sm:text-[24px] font-[650] tracking-[-0.02em] text-[#172B4D] leading-tight xl:whitespace-nowrap">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && <p className="text-[12.5px] sm:text-[13px] text-[#718096] mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0 w-full xl:w-auto no-print">{actions}</div>}
    </div>
  );
}

export function InfoTooltip({ text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((v) => !v)}
        className="text-[#94A3B8] hover:text-[#2563EB] p-0.5 rounded transition-colors"
        aria-label="Metric explanation"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.span
            role="tooltip"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.15 }}
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 p-2.5 rounded-lg bg-[#172033] text-white text-[11px] leading-relaxed shadow-lg z-50 pointer-events-none"
          >
            {text}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

export function SkeletonBlock({ className = 'h-4 w-full' }) {
  return <div className={`animate-pulse rounded-md bg-[#E2E8F0]/80 ${className}`} />;
}

export function SkeletonDashboard() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-3">
            <SkeletonBlock className="h-3 w-28" />
            <SkeletonBlock className="h-8 w-20" />
            <SkeletonBlock className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 h-60">
        <SkeletonBlock className="h-4 w-48 mb-4" />
        <SkeletonBlock className="h-44 w-full" />
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-xl p-5 h-56">
          <SkeletonBlock className="h-4 w-48 mb-4" />
          <SkeletonBlock className="h-40 w-full" />
        </div>
        <div className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-5 h-56">
          <SkeletonBlock className="h-4 w-40 mb-4" />
          <SkeletonBlock className="h-40 w-full" />
        </div>
      </div>
    </div>
  );
}

export function SkeletonTable({ rows = 6 }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading table">
      <SkeletonBlock className="h-9 w-full" />
      {Array.from({ length: rows }).map((_, i) => (
        <SkeletonBlock key={i} className="h-11 w-full" />
      ))}
    </div>
  );
}

export function LoadingState({ message = 'Loading dress analytics...' }) {
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl p-8">
      <div className="flex items-center gap-3 mb-5 text-[#64748B]">
        <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
        <span className="text-[13px] font-medium">{message}</span>
      </div>
      <SkeletonTable rows={5} />
    </div>
  );
}

export function ErrorState({ title = 'Unable to load data', message = 'Something went wrong while fetching records.', onRetry }) {
  return (
    <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-white text-[#DC2626] flex items-center justify-center shrink-0 border border-red-200">
          <AlertCircle className="w-5 h-5" />
        </div>
        <div>
          <h4 className="text-[14px] font-semibold text-[#172033]">{title}</h4>
          <p className="text-[13px] text-[#64748B] mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try Again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  title = 'No records available',
  description = 'Adjust your filters or date range to inspect recorded telemetry.',
  action = null,
  icon: Icon = Database,
  compact = false,
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center border border-dashed border-[#E5EAF1] rounded-xl bg-[#F6F8FC] ${compact ? 'py-5 px-4' : 'py-9 px-5'
        }`}
    >
      <div className="w-9 h-9 rounded-lg bg-white border border-[#E5EAF1] flex items-center justify-center text-[#2864DC] mb-2">
        <Icon className="w-4 h-4" />
      </div>
      <p className="text-[13.5px] font-semibold text-[#172B4D]">{title}</p>
      <p className="text-[12px] text-[#718096] mt-0.5 max-w-md">{description}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function NoPermissionState({ roleName, permission }) {
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center max-w-lg mx-auto mt-10">
      <div className="w-12 h-12 rounded-xl bg-amber-50 text-[#D97706] flex items-center justify-center mx-auto mb-3">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <h2 className="text-[18px] font-semibold text-[#172033]">Access Restricted</h2>
      <p className="text-[13px] text-[#64748B] mt-2">
        Your current role ({roleName}) does not have access to this section
        {permission ? ` (${permission})` : ''}. Contact a Super Admin if you need access.
      </p>
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle = '', children, maxWidth = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className={`bg-white rounded-xl shadow-xl border border-[#E2E8F0] w-full ${maxWidth} max-h-[90vh] flex flex-col`}
          >
            <div className="px-6 py-4 border-b border-[#F1F5F9] flex items-start justify-between gap-4">
              <div>
                <h3 id="modal-title" className="text-[16px] font-semibold text-[#172033]">{title}</h3>
                {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Drawer({ open, onClose, title, subtitle = '', children, width = 'max-w-xl' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className={`bg-white h-full w-full ${width} border-l border-[#E2E8F0] shadow-2xl flex flex-col`}
          >
            <div className="px-6 py-4 border-b border-[#F1F5F9] flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h3 className="text-[16px] font-semibold text-[#172033] truncate">{title}</h3>
                {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5 truncate">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
                aria-label="Close details drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = 'Confirm Action',
  description = 'Are you sure you want to proceed?',
  confirmLabel = 'Confirm',
  destructive = false,
  loading = false,
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-[13px] text-[#64748B] leading-relaxed">{description}</p>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button
          variant={destructive ? 'destructive' : 'primary'}
          onClick={onConfirm}
          loading={loading}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function FormField({ label, htmlFor, required = false, hint = '', error = '', children }) {
  return (
    <div>
      {label && (
        <label htmlFor={htmlFor} className="block text-[12px] font-medium text-[#172033] mb-1.5">
          {label}
          {required && <span className="text-[#DC2626] ml-0.5" aria-hidden="true">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-[12px] text-[#DC2626] mt-1">{error}</p>
      ) : hint ? (
        <p className="text-[11px] text-[#94A3B8] mt-1">{hint}</p>
      ) : null}
    </div>
  );
}

export const INPUT_CLASS =
  'w-full h-9 px-3 text-[13px] text-[#172B4D] bg-white border border-[#E5EAF1] rounded-lg placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2864DC] focus:ring-2 focus:ring-[#2864DC]/20 disabled:bg-[#F6F8FC] disabled:text-[#718096] transition-colors';

export function SearchableSelect({
  options = [],
  value,
  onChange,
  placeholder = 'Select an option...',
  emptyLabel = 'All / None',
  allowEmpty = true,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    function handleOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const selected = options.find((o) => String(o.value) === String(value));
  const filtered = options.filter((o) =>
    `${o.label} ${o.subLabel || ''}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`${INPUT_CLASS} flex items-center justify-between text-left`}
      >
        <span className={selected ? 'text-[#172033] truncate' : 'text-[#94A3B8] truncate'}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown className="w-4 h-4 text-[#94A3B8] shrink-0 ml-2" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16 }}
            className="absolute left-0 right-0 mt-1 bg-white border border-[#E2E8F0] rounded-xl shadow-lg z-50 overflow-hidden"
          >
            <div className="p-2 border-b border-[#F1F5F9]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter options..."
                  className="w-full h-8 pl-8 pr-2.5 text-[12px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
            </div>
            <div className="max-h-56 overflow-y-auto py-1">
              {allowEmpty && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                    setQuery('');
                  }}
                  className="w-full px-3 py-2 text-left text-[12px] text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center justify-between transition-colors"
                >
                  <span>{emptyLabel}</span>
                  {!value && <Check className="w-3.5 h-3.5 text-[#2563EB]" />}
                </button>
              )}
              {filtered.length === 0 ? (
                <p className="px-3 py-4 text-center text-[12px] text-[#94A3B8]">No matching options</p>
              ) : (
                filtered.map((opt) => {
                  const isSel = String(opt.value) === String(value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`w-full px-3 py-2 text-left text-[12px] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center justify-between gap-2 transition-colors ${isSel ? 'bg-[#DBEAFE] text-[#1D4ED8] font-medium' : 'text-[#172033]'
                        }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        {opt.subLabel && <div className="text-[11px] text-[#64748B] truncate">{opt.subLabel}</div>}
                      </div>
                      {isSel && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
