import React from 'react';

/**
 * Official StyleHub — Fashion Retail Intelligence Brand Lockup
 */
export function BrandMark({ size = 34, darkBadge = false, className = '' }) {
  return (
    <img
      src="/images/stylehub-logo.png"
      alt="StyleHub"
      width={size}
      height={size}
      style={{ width: `${size}px`, height: `${size}px` }}
      className={`shrink-0 object-contain select-none ${className}`}
    />
  );
}

export function BrandLogo({ showSubtitle = true, size = 34, compact = false, className = '' }) {
  if (compact) {
    return <BrandMark size={size} className={className} />;
  }
  const heightPx = Math.max(44, Math.round(size * 1.35));
  return (
    <div className={`inline-flex items-center min-w-0 overflow-hidden ${className}`}>
      <img
        src="/images/stylehub-logo.png"
        alt="StyleHub — Fashion Retail Intelligence"
        style={{ height: `${heightPx}px` }}
        className="w-auto max-w-full object-contain object-left select-none"
      />
    </div>
  );
}
