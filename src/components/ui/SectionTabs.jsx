import React, { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { SECTION_TABS } from '../../config/navigation.js';
import { useAuth } from '../../context/AuthContext.jsx';

/**
 * Design System Guide v1.0 workspace tab tray:
 * Single horizontal line with clean horizontal scroll when viewport is narrow (no multi-line wrapping).
 */
export function SectionTabs({ section }) {
  const { hasPermission } = useAuth();
  const { pathname } = useLocation();
  const navRef = useRef(null);
  const rawTabs = SECTION_TABS[section] || [];
  const tabs = rawTabs.filter((t) => !t.perm || hasPermission(t.perm));

  useEffect(() => {
    const activeEl = navRef.current?.querySelector('[aria-current="page"]');
    activeEl?.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
  }, [pathname]);

  if (tabs.length <= 1) return null;

  return (
    <nav
      ref={navRef}
      aria-label={`${section} section navigation`}
      className="flex flex-nowrap items-center gap-1 overflow-x-auto bg-white border border-[#E5EAF1] rounded-xl p-1 shadow-[0_1px_2px_rgba(23,43,77,0.04)] mb-5 max-w-full"
    >
      {tabs.map((tab) => (
        <NavLink
          key={tab.path}
          to={tab.path}
          className={({ isActive }) =>
            `px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              isActive
                ? 'bg-[#2864DC] text-white font-semibold shadow-xs'
                : 'text-[#718096] hover:bg-[#EAF1FF] hover:text-[#2864DC]'
            }`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
