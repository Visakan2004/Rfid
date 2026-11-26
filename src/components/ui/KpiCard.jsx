import React, { useEffect, useState } from 'react';
import { ArrowRight, ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import { InfoTooltip } from './Primitives.jsx';

function useAnimatedNumber(target) {
  const isNum = typeof target === 'number' && Number.isFinite(target);
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (!isNum) {
      setDisplay(target);
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplay(target);
      return;
    }
    let rafId;
    const duration = 380;
    const startVal = 0;
    const startTs = performance.now();
    const decimals = Number.isInteger(target) ? 0 : 1;

    const tick = (now) => {
      const elapsed = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      const current = startVal + (target - startVal) * eased;
      setDisplay(decimals === 0 ? Math.round(current) : Number(current.toFixed(decimals)));
      if (elapsed < 1) rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target, isNum]);

  return display;
}

export function KpiCard({
  title,
  value,
  subValue,
  changePct,
  unit,
  tooltip,
  icon: Icon,
  sparkline = [],
  statusDot = null,
  comparisonUnavailableText = 'Comparison unavailable',
  onClick = null,
}) {
  const hasChange = changePct !== null && changePct !== undefined;
  const isPositive = hasChange && changePct > 0;
  const isNegative = hasChange && changePct < 0;
  const animatedValue = useAnimatedNumber(value);

  const Wrapper = onClick ? 'button' : 'div';
  const dotColor =
    statusDot === 'online'
      ? 'bg-[#16A34A]'
      : statusDot === 'warning'
        ? 'bg-[#D97706]'
        : statusDot === 'offline'
          ? 'bg-[#DC2626]'
          : null;

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick || undefined}
      className={`group bg-white rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 text-left flex flex-col justify-between transition-all duration-150 hover:border-[#2563EB]/55 hover:shadow-md ${
        onClick ? 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {dotColor && <span className={`w-2 h-2 rounded-full ${dotColor} shrink-0`} aria-hidden="true" />}
          <span className="text-[12px] font-medium text-[#64748B] group-hover:text-[#172033] leading-snug transition-colors">
            {title}
          </span>
          {tooltip && <InfoTooltip text={tooltip} />}
        </div>
        {Icon && (
          <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] group-hover:bg-[#DBEAFE] text-[#2563EB] flex items-center justify-center shrink-0 transition-colors">
            <Icon className="w-4 h-4" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="mt-3">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="text-[28px] font-semibold tracking-[-0.02em] text-[#172033] leading-none tabular-nums">
              {typeof animatedValue === 'number' ? animatedValue.toLocaleString() : animatedValue}
            </span>
            {unit && typeof value === 'number' && (
              <span className="text-[12px] font-medium text-[#64748B]">{unit}</span>
            )}
          </div>
          {onClick && (
            <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all shrink-0" aria-hidden="true" />
          )}
        </div>
        {subValue && (
          <p className="text-[12px] text-[#64748B] mt-1.5 truncate" title={subValue}>{subValue}</p>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
        {hasChange ? (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
              isPositive
                ? 'bg-emerald-50 text-[#16A34A]'
                : isNegative
                  ? 'bg-red-50 text-[#DC2626]'
                  : 'bg-[#F8FAFC] text-[#64748B]'
            }`}
          >
            {isPositive ? (
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            ) : isNegative ? (
              <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Minus className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{isPositive ? `+${changePct}%` : `${changePct}%`} vs prior</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8]">
            <Info className="w-3 h-3" aria-hidden="true" />
            <span>{comparisonUnavailableText}</span>
          </span>
        )}

        {sparkline.length > 1 && <MiniSparkline data={sparkline} />}
      </div>
    </Wrapper>
  );
}

function MiniSparkline({ data }) {
  const max = Math.max(1, ...data);
  const min = Math.min(...data);
  const span = Math.max(1, max - min);
  const w = 56;
  const h = 20;
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0" aria-hidden="true">
      <polyline fill="none" stroke="#2563EB" strokeWidth="1.75" points={pts} />
    </svg>
  );
}
