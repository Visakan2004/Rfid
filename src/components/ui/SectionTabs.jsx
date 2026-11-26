import React from 'react';
import { NavLink } from 'react-router-dom';
import { SECTION_TABS } from '../../config/navigation.js';
import { useAuth } from '../../context/AuthContext.jsx';

/**
 * Clean workspace-level pill tabs linking views within a consolidated top-level section.
 */
export function SectionTabs({ section }) {
  const { hasPermission } = useAuth();
  const rawTabs = SECTION_TABS[section] || [];
  const tabs = rawTabs.filter((t) => !t.perm || hasPermission(t.perm));
  if (tabs.length <= 1) return null;

  return (
    <nav
      aria-label={`${section} section navigation`}
      className="flex flex-wrap items-center gap-1 bg-white border border-[#E2E8F0] rounded-xl p-1.5 mb-5"
    >
      {tabs.map((tab) => (
        <NavLink
          key={tab.path}
          to={tab.path}
          className={({ isActive }) =>
            `px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-[#EFF6FF] text-[#2563EB] font-semibold border border-[#BFDBFE]'
                : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172033] border border-transparent'
            }`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
