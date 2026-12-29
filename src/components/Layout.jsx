import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Shield,
  Sliders,
  User,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useWebSocket } from '../context/WebSocketContext.jsx';
import { ADMIN_NAV, MAIN_NAV, SETTINGS_NAV, findBreadcrumb } from '../config/navigation.js';
import { apiRequest } from '../api/client.js';
import CommandPalette from './CommandPalette.jsx';
import { BrandLogo, BrandMark } from './BrandLogo.jsx';

/**
 * Shared white-and-blue navigation rail content used by both the collapsible desktop sidebar
 * and the responsive mobile navigation drawer.
 */
function SidebarNavContent({
  visibleNavItems,
  isNavItemActive,
  collapsed = false,
  onToggleCollapse = null,
  onNavigate = null,
  showCloseButton = false,
}) {
  return (
    <>
      <div
        className={`h-20 flex items-center border-b border-[#E5EAF1] shrink-0 ${
          collapsed ? 'justify-center px-2' : 'justify-between gap-1.5 px-2'
        }`}
      >
        {!collapsed && (
          <Link
            to="/dashboard"
            onClick={onNavigate || undefined}
            className="flex-1 flex items-center min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg"
          >
            <BrandLogo size={45} showSubtitle />
          </Link>
        )}

        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            className="w-8 h-8 rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}

        {showCloseButton && (
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close Navigation"
            title="Close Navigation"
            className="w-8 h-8 rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-hidden px-2.5 py-4 space-y-1" aria-label="Main navigation">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive(item);
          return (
            <div key={item.id} className="relative group/nav">
              <Link
                to={item.path}
                onClick={onNavigate || undefined}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`relative flex items-center ${
                  collapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5'
                } min-h-[42px] sm:min-h-0 rounded-lg text-[13px] border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                  active
                    ? 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE] font-semibold'
                    : 'bg-transparent border-transparent text-[#0F172A] font-medium hover:bg-[#F8FAFC] hover:text-[#2563EB]'
                }`}
              >
                {active && !collapsed && (
                  <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#2563EB]" aria-hidden="true" />
                )}
                <Icon
                  className={`w-[17px] h-[17px] shrink-0 transition-colors ${
                    active ? 'text-[#2563EB]' : 'text-[#64748B] group-hover/nav:text-[#2563EB]'
                  }`}
                  aria-hidden="true"
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>

              {collapsed && (
                <span
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover/nav:opacity-100 group-focus-within/nav:opacity-100 transition-opacity duration-150 fixed left-[78px] -translate-y-8 px-2.5 py-1 rounded-md bg-[#172033] text-white text-[11px] font-medium whitespace-nowrap shadow-md z-50"
                >
                  {item.label}
                </span>
              )}
            </div>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="px-4 py-3 border-t border-[#F1F5F9] text-[11px] text-[#64748B]">
          Admin &amp; Settings in Profile menu
        </div>
      )}
    </>
  );
}

export default function Layout({ children }) {
  const { user, logout, hasPermission } = useAuth();
  const { filters } = useFilters();
  const { status: wsStatus } = useWebSocket();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('retailpulse_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const menuTriggerRef = useRef(null);
  const [recentOpen, setRecentOpen] = useState(false);
  const recentRef = useRef(null);
  const [recentPages, setRecentPages] = useState(() => {
    try {
      const raw = localStorage.getItem('retailpulse_recent_pages');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const notifRef = useRef(null);

  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef(null);

  const breadcrumb = findBreadcrumb(location.pathname);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('retailpulse_sidebar_collapsed', String(next));
      } catch {
        // ignore storage error
      }
      return next;
    });
  }

  useEffect(() => {
    if (!location.pathname || location.pathname === '/login') return;
    setRecentPages((prev) => {
      const next = [
        { path: location.pathname, label: breadcrumb.page, group: breadcrumb.group },
        ...prev.filter((p) => p.path !== location.pathname),
      ].slice(0, 6);
      try {
        localStorage.setItem('retailpulse_recent_pages', JSON.stringify(next));
      } catch {
        // ignore storage error
      }
      return next;
    });
  }, [location.pathname, breadcrumb.page, breadcrumb.group]);

  const visibleNavItems = useMemo(() => {
    return MAIN_NAV.filter((item) => {
      if (item.anyPerms) {
        return item.anyPerms.some((p) => hasPermission(p));
      }
      return !item.perm || hasPermission(item.perm);
    });
  }, [hasPermission]);

  const adminMenuItems = useMemo(
    () => ADMIN_NAV.items.filter((item) => !item.perm || hasPermission(item.perm)),
    [hasPermission]
  );

  const settingsMenuItems = useMemo(
    () => SETTINGS_NAV.items.filter((item) => !item.perm || hasPermission(item.perm)),
    [hasPermission]
  );

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function onKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
          setTimeout(() => menuTriggerRef.current?.focus(), 0);
        }
        setRecentOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    function handleOutside(e) {
      if (recentRef.current && !recentRef.current.contains(e.target)) setRecentOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  async function fetchNotifications() {
    try {
      const data = await apiRequest('/api/notifications?limit=15');
      setNotifications(data.items || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // ignore polling failures
    }
  }

  useEffect(() => {
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 30000);
    return () => clearInterval(timer);
  }, []);

  async function handleMarkAllRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    fetchNotifications();
  }

  async function handleMarkOneRead(id) {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
    fetchNotifications();
  }

  async function handleLogout() {
    setProfileOpen(false);
    setDrawerOpen(false);
    await logout();
    navigate('/login', { replace: true });
  }

  function isNavItemActive(item) {
    if (location.pathname === item.path) return true;
    return (item.matchPrefixes || []).some((prefix) => location.pathname.startsWith(prefix));
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen w-full overflow-x-clip flex bg-[#F6F8FC]">
        {/* Static Compact Collapsible White Sidebar (Desktop) */}
        <motion.aside
          id="retailpulse-static-sidebar"
          aria-label="Primary sidebar navigation"
          initial={false}
          animate={{ width: collapsed ? 72 : 240 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="hidden lg:flex lg:flex-col lg:shrink-0 sticky top-0 h-screen bg-white border-r border-[#E5EAF1] select-none z-20 overflow-hidden"
        >
          <SidebarNavContent
            visibleNavItems={visibleNavItems}
            isNavItemActive={isNavItemActive}
            collapsed={collapsed}
            onToggleCollapse={toggleCollapsed}
          />
        </motion.aside>

        {/* Responsive Mobile White Navigation Drawer (< lg) */}
        <AnimatePresence>
          {drawerOpen && (
            <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Main navigation drawer">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setDrawerOpen(false)}
                className="fixed inset-0 bg-slate-900/25 backdrop-blur-[1.5px]"
                aria-hidden="true"
              />

              <motion.aside
                id="retailpulse-nav-drawer"
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-10 w-[264px] max-w-[85vw] h-screen bg-white border-r border-[#E2E8F0] shadow-[12px_0_32px_rgba(15,23,42,0.08)] flex flex-col select-none"
              >
                <SidebarNavContent
                  visibleNavItems={visibleNavItems}
                  isNavItemActive={isNavItemActive}
                  onNavigate={() => setDrawerOpen(false)}
                  showCloseButton
                />
              </motion.aside>
            </div>
          )}
        </AnimatePresence>

        {/* Main Content Column (Header + Workspace) */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-[60px] bg-white border-b border-[#E5EAF1] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative group/menu lg:hidden">
                <button
                  ref={menuTriggerRef}
                  type="button"
                  onClick={() => setDrawerOpen((v) => !v)}
                  aria-label={drawerOpen ? 'Close Navigation' : 'Open Navigation'}
                  aria-expanded={drawerOpen}
                  aria-controls="retailpulse-nav-drawer"
                  title={drawerOpen ? 'Close Navigation' : 'Open Navigation'}
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg bg-white border border-[#E2E8F0] text-[#172033] hover:bg-[#EFF6FF] hover:border-[#2563EB] hover:text-[#2563EB] flex items-center justify-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer shrink-0"
                >
                  {drawerOpen ? <X className="w-[18px] h-[18px]" aria-hidden="true" /> : <Menu className="w-[18px] h-[18px]" aria-hidden="true" />}
                </button>
              </div>

              <Link
                to="/dashboard"
                className="flex lg:hidden items-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg pr-1"
              >
                <img
                  src="/images/stylehub-logo.png"
                  alt="StyleHub"
                  className="h-7 w-auto max-w-[116px] object-contain object-left select-none"
                />
              </Link>

              <span className="h-5 w-px bg-[#E5EAF1] hidden sm:inline-block lg:hidden shrink-0" aria-hidden="true" />

              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12px] min-w-0">
                <span className="text-[#718096] font-medium hidden md:inline truncate">
                  {breadcrumb.group}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] hidden md:inline shrink-0" aria-hidden="true" />
                <span className="text-[#172B4D] font-semibold truncate">{breadcrumb.page}</span>
              </nav>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <div
                title={
                  filters.dataSource === 'live'
                    ? 'Filtering Physical Hardware Telemetry Only'
                    : filters.dataSource === 'simulated'
                      ? 'Filtering Simulated Telemetry Only'
                      : 'Showing Combined Telemetry (Pipeline-Tagged)'
                }
                className="hidden xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#475569]"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    filters.dataSource === 'live'
                      ? 'bg-[#16A34A]'
                      : filters.dataSource === 'simulated'
                        ? 'bg-[#2563EB]'
                        : 'bg-[#64748B]'
                  }`}
                />
                <span>
                  {filters.dataSource === 'live'
                    ? 'Source: Physical'
                    : filters.dataSource === 'simulated'
                      ? 'Source: Simulated'
                      : 'Source: All'}
                </span>
              </div>

              <div
                aria-label={`WebSocket ${wsStatus}`}
                title={`Live Telemetry Socket: ${wsStatus}`}
                className={`hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-semibold ${
                  wsStatus === 'connected'
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15966A]'
                    : wsStatus === 'connecting'
                      ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B4710E]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC4C4C]'
                }`}
              >
                {wsStatus === 'connected' ? (
                  <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {wsStatus === 'connected'
                    ? 'WS Connected'
                    : wsStatus === 'connecting'
                      ? 'WS Connecting'
                      : 'WS Disconnected'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Global search and command palette"
                className="h-9 px-3 rounded-lg bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] flex items-center gap-2.5 text-[12px] text-[#64748B] hover:text-[#2563EB] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer sm:w-56 lg:w-64 justify-between"
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline truncate">Search products, tags, pages...</span>
                </span>
                <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[10px] font-semibold text-[#64748B]">
                  ⌘K
                </kbd>
              </button>

              <div className="relative hidden sm:block" ref={recentRef}>
                <button
                  type="button"
                  onClick={() => setRecentOpen((v) => !v)}
                  title="Recent pages"
                  aria-label="Recent pages"
                  className="w-9 h-9 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[#64748B] hover:text-[#2563EB] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
                >
                  <Clock className="w-4 h-4" aria-hidden="true" />
                </button>
                <AnimatePresence>
                  {recentOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.15 }}
                      className="absolute right-0 mt-2 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-xl py-1.5 z-40"
                    >
                      <div className="px-3.5 py-1.5 border-b border-[#F1F5F9] text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                        Recent Views
                      </div>
                      {recentPages.length === 0 ? (
                        <p className="p-4 text-[12px] text-[#64748B] text-center">No recent views yet.</p>
                      ) : (
                        recentPages.map((rp) => (
                          <button
                            key={rp.path}
                            type="button"
                            onClick={() => {
                              setRecentOpen(false);
                              navigate(rp.path);
                            }}
                            className="w-full px-3.5 py-2 text-left hover:bg-[#EFF6FF] transition-colors flex flex-col cursor-pointer"
                          >
                            <span className="text-[12px] font-medium text-[#172033] truncate">{rp.label}</span>
                            <span className="text-[11px] text-[#64748B] truncate">{rp.group}</span>
                          </button>
                        ))
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="relative w-9 h-9 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[#64748B] hover:text-[#2563EB] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
                  aria-label="Open notifications"
                >
                  <Bell className="w-4 h-4" aria-hidden="true" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-semibold flex items-center justify-center">
                      {unreadCount}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {notifOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-[#E2E8F0] rounded-xl shadow-xl z-40 overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[#172033]">Notifications</span>
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-[12px] font-medium text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                        </button>
                      </div>
                      <div className="max-h-80 overflow-y-auto divide-y divide-[#F1F5F9]">
                        {notifications.length === 0 ? (
                          <p className="p-6 text-center text-[12px] text-[#64748B]">All caught up — no alerts.</p>
                        ) : (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => !n.is_read && handleMarkOneRead(n.id)}
                              className={`w-full text-left p-3.5 hover:bg-[#EFF6FF] transition-colors cursor-pointer ${
                                n.is_read ? 'opacity-70' : 'bg-[#EFF6FF]/60'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[12px] font-semibold text-[#172033]">{n.title}</span>
                                <span className="text-[11px] text-[#94A3B8] shrink-0">
                                  {n.created_at?.slice(0, 16).replace('T', ' ')}
                                </span>
                              </div>
                              <p className="text-[12px] text-[#64748B] mt-1 leading-snug">{n.message}</p>
                            </button>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* User Profile + Contextual Administration & Settings Menu */}
              <div className="relative" ref={profileRef}>
                <button
                  type="button"
                  onClick={() => setProfileOpen((v) => !v)}
                  className="h-9 flex items-center gap-2 pl-1.5 pr-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:border-[#BFDBFE] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
                  aria-label="User profile, administration, and settings menu"
                >
                  <div className="w-6 h-6 rounded-full bg-[#2563EB] text-white flex items-center justify-center text-[11px] font-semibold">
                    {(user?.full_name || 'U').slice(0, 2).toUpperCase()}
                  </div>
                  <span className="hidden sm:block text-[12px] font-medium text-[#172033] max-w-[120px] truncate">
                    {user?.full_name}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" aria-hidden="true" />
                </button>

                <AnimatePresence>
                  {profileOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-2 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-xl py-1.5 z-40 text-[12px] max-h-[80vh] overflow-y-auto"
                    >
                      <div className="px-3.5 py-2 border-b border-[#F1F5F9]">
                        <p className="font-semibold text-[#172033] truncate">{user?.full_name}</p>
                        <p className="text-[11px] text-[#64748B] truncate">{user?.email}</p>
                        <p className="text-[10px] font-semibold text-[#2563EB] mt-0.5 uppercase tracking-wide">{user?.primaryRole}</p>
                      </div>

                      {settingsMenuItems.length > 0 && (
                        <div className="py-1">
                          <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                            Profile &amp; Settings
                          </div>
                          {settingsMenuItems.map((it) => {
                            const IconComp = it.path === '/settings/profile' ? User : it.path === '/settings/analytics' ? Sliders : Settings;
                            return (
                              <button
                                key={it.path}
                                type="button"
                                onClick={() => {
                                  setProfileOpen(false);
                                  navigate(it.path);
                                }}
                                className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center gap-2 transition-colors cursor-pointer"
                              >
                                <IconComp className="w-3.5 h-3.5 text-[#64748B]" /> {it.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {adminMenuItems.length > 0 && (
                        <div className="py-1 border-t border-[#F1F5F9]">
                          <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                            Administration
                          </div>
                          {adminMenuItems.map((it) => (
                            <button
                              key={it.path}
                              type="button"
                              onClick={() => {
                                setProfileOpen(false);
                                navigate(it.path);
                              }}
                              className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB] flex items-center gap-2 transition-colors cursor-pointer"
                            >
                              <Shield className="w-3.5 h-3.5 text-[#64748B]" /> {it.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="my-1 border-t border-[#F1F5F9]" />
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full px-3.5 py-2 text-left text-[#DC2626] hover:bg-red-50 flex items-center gap-2 font-medium transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Sign Out
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </header>

          {/* Clean Enterprise Workspace */}
          <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-7 py-3.5 sm:py-5 min-w-0">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.14, ease: 'easeOut' }}
            >
              {children}
            </motion.div>
          </main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </MotionConfig>
  );
}
