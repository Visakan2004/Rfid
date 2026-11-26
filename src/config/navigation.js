import {
  Activity,
  Building2,
  FileBarChart2,
  LayoutDashboard,
  RadioTower,
  Settings,
  Shield,
  Shirt,
} from 'lucide-react';

/**
 * Simplified 6-item Primary Navigation (flat single-level sidebar links; no nested submenus).
 * Administration and Settings are surfaced cleanly in the User Profile menu based on permissions.
 */
export const MAIN_NAV = [
  {
    id: 'overview',
    label: 'Overview',
    path: '/dashboard',
    icon: LayoutDashboard,
    perm: 'dashboard.view',
    matchPrefixes: ['/dashboard', '/live', '/kpis'],
  },
  {
    id: 'rfid',
    label: 'RFID Monitoring',
    path: '/rfid/readers',
    icon: RadioTower,
    perm: 'rfid.view',
    matchPrefixes: ['/rfid/'],
  },
  {
    id: 'customer_analysis',
    label: 'Customer Analysis',
    path: '/analytics/overview',
    icon: Activity,
    perm: 'analytics.view',
    matchPrefixes: ['/analytics/'],
  },
  {
    id: 'product_management',
    label: 'Product Management',
    path: '/admin/products',
    icon: Shirt,
    perm: 'products.view',
    matchPrefixes: ['/admin/products', '/admin/categories', '/products/'],
  },
  {
    id: 'store_analytics',
    label: 'Store Analytics',
    path: '/stores/overview',
    icon: Building2,
    perm: 'analytics.view',
    anyPerms: ['analytics.view', 'stores.view'],
    matchPrefixes: ['/stores/', '/bi/', '/overhead-rfid'],
  },
  {
    id: 'reports',
    label: 'Reports',
    path: '/reports/custom',
    icon: FileBarChart2,
    perm: 'reports.view',
    matchPrefixes: ['/reports/'],
  },
];

/**
 * Contextual page-level tabs rendered inside consolidated sections.
 */
export const SECTION_TABS = {
  overview: [
    { label: 'Executive Overview', path: '/dashboard', perm: 'dashboard.view' },
    { label: 'Live Activity', path: '/live', perm: 'rfid.view' },
    { label: 'KPI Definitions', path: '/kpis', perm: 'dashboard.view' },
  ],
  rfid: [
    { label: 'RFID Readers', path: '/rfid/readers', perm: 'rfid.view' },
    { label: 'RFID Tags', path: '/rfid/tags', perm: 'rfid.view' },
    { label: 'Detection Events', path: '/rfid/events', perm: 'rfid.view' },
    { label: 'Device Health', path: '/rfid/health', perm: 'rfid.view' },
  ],
  // Strictly the 7 Customer Analysis areas
  customer_analysis: [
    { label: 'Customer Engagement', path: '/analytics/overview', perm: 'analytics.view' },
    { label: 'Dress Preferences', path: '/analytics/preferences', perm: 'analytics.view' },
    { label: 'Interaction Duration', path: '/analytics/duration', perm: 'analytics.view' },
    { label: 'Shopping Behaviour', path: '/analytics/sessions', perm: 'analytics.view' },
    { label: 'Repeat Engagement', path: '/analytics/repeat', perm: 'analytics.view' },
    { label: 'Engagement Segmentation', path: '/analytics/product-engagement', perm: 'analytics.view' },
    { label: 'Customer Journey', path: '/analytics/funnel', perm: 'analytics.view' },
  ],
  product_management: [
    { label: 'Product Catalog', path: '/admin/products', perm: 'products.view' },
    { label: 'Product Performance', path: '/products/performance', perm: 'products.view' },
    { label: 'Sizes & Colours', path: '/products/colours', perm: 'products.view' },
    { label: 'Compare SKUs', path: '/products/compare', perm: 'products.view' },
    { label: 'Categories', path: '/admin/categories', perm: 'products.view' },
    { label: 'RFID Tag Mapping', path: '/products/rfid-mapping', perm: 'rfid.view' },
  ],
  store_analytics: [
    { label: 'Store Overview', path: '/stores/overview', perm: 'stores.view' },
    { label: 'Zone Performance', path: '/stores/zone-performance', perm: 'stores.view' },
    { label: 'Zone Heatmap', path: '/stores/heatmap', perm: 'stores.view' },
    { label: 'Peak Hours & Trends', path: '/bi/peak-hours', perm: 'analytics.view' },
    { label: 'Boutique Comparison', path: '/bi/comparative', perm: 'analytics.view' },
    { label: 'Overhead RFID (ZX-OH)', path: '/overhead-rfid', perm: 'analytics.view' },
  ],
  reports: [
    { label: 'Custom Builder', path: '/reports/custom', perm: 'reports.view' },
    { label: 'Daily Reports', path: '/reports/daily', perm: 'reports.view' },
    { label: 'Weekly Reports', path: '/reports/weekly', perm: 'reports.view' },
    { label: 'Monthly Reports', path: '/reports/monthly', perm: 'reports.view' },
    { label: 'Export History', path: '/reports/history', perm: 'reports.view' },
  ],
  administration: [
    { label: 'Users', path: '/admin/users', perm: 'admin.users' },
    { label: 'Roles & Permissions', path: '/admin/roles', perm: 'admin.roles' },
    { label: 'Boutiques & Zones', path: '/admin/stores', perm: 'stores.manage' },
    { label: 'Audit Logs', path: '/admin/audit-logs', perm: 'admin.audit' },
    { label: 'Data Quality', path: '/admin/data-quality', perm: 'rfid.view' },
    { label: 'Simulation', path: '/admin/simulation', perm: 'rfid.ingest' },
  ],
  settings: [
    { label: 'General & Boutique', path: '/settings/general', perm: 'settings.view' },
    { label: 'Analytics Rules', path: '/settings/analytics', perm: 'settings.view' },
    { label: 'RFID & Notifications', path: '/settings/rfid', perm: 'settings.view' },
    { label: 'Retention & Security', path: '/settings/retention', perm: 'settings.manage' },
    { label: 'My Profile', path: '/settings/profile', perm: null },
  ],
};

/**
 * Administration & Settings rendered inside User Profile menu according to permissions
 */
export const ADMIN_NAV = {
  id: 'administration',
  label: 'Administration',
  icon: Shield,
  items: [
    { label: 'Users & Access', path: '/admin/users', perm: 'admin.users' },
    { label: 'Roles & Permissions', path: '/admin/roles', perm: 'admin.roles' },
    { label: 'Boutiques & Zones', path: '/admin/stores', perm: 'stores.manage' },
    { label: 'Data Quality', path: '/admin/data-quality', perm: 'rfid.view' },
    { label: 'Simulation Tools', path: '/admin/simulation', perm: 'rfid.ingest' },
    { label: 'Audit Logs', path: '/admin/audit-logs', perm: 'admin.audit' },
  ],
};

export const SETTINGS_NAV = {
  id: 'settings',
  label: 'Settings',
  icon: Settings,
  items: [
    { label: 'General & Boutique Settings', path: '/settings/general', perm: 'settings.view' },
    { label: 'Analytics & Session Rules', path: '/settings/analytics', perm: 'settings.view' },
    { label: 'RFID & Alert Thresholds', path: '/settings/rfid', perm: 'settings.view' },
    { label: 'Retention & Security', path: '/settings/retention', perm: 'settings.manage' },
    { label: 'My Profile', path: '/settings/profile', perm: null },
  ],
};

export const SIDEBAR_MENUS = MAIN_NAV;

const ROUTE_META = {
  '/dashboard': { group: 'Overview', page: 'Executive Overview' },
  '/live': { group: 'Overview', page: 'Live Activity' },
  '/kpis': { group: 'Overview', page: 'KPI Definitions' },

  '/rfid/readers': { group: 'RFID Monitoring', page: 'RFID Readers' },
  '/rfid/tags': { group: 'RFID Monitoring', page: 'RFID Tags' },
  '/rfid/events': { group: 'RFID Monitoring', page: 'Detection Events' },
  '/rfid/health': { group: 'RFID Monitoring', page: 'Device Health' },
  '/rfid/config': { group: 'RFID Monitoring', page: 'Device Configuration' },
  '/rfid/status': { group: 'RFID Monitoring', page: 'Reader Connection Status' },

  '/analytics/overview': { group: 'Customer Analysis', page: 'Customer Engagement' },
  '/analytics/preferences': { group: 'Customer Analysis', page: 'Dress & Product Preferences' },
  '/analytics/duration': { group: 'Customer Analysis', page: 'Interaction Duration' },
  '/analytics/sessions': { group: 'Customer Analysis', page: 'Shopping Behaviour' },
  '/analytics/repeat': { group: 'Customer Analysis', page: 'Repeat Engagement' },
  '/analytics/product-engagement': { group: 'Customer Analysis', page: 'Engagement Segmentation' },
  '/analytics/funnel': { group: 'Customer Analysis', page: 'Customer Journey' },
  '/analytics/departments': { group: 'Customer Analysis', page: "Men's vs Women's Analytics" },
  '/analytics/visit-trends': { group: 'Customer Analysis', page: 'Interaction Trends' },

  '/admin/products': { group: 'Product Management', page: 'Product Catalog' },
  '/admin/products/men': { group: 'Product Management', page: "Men's Wear" },
  '/admin/products/women': { group: 'Product Management', page: "Women's Wear" },
  '/admin/categories': { group: 'Product Management', page: 'Categories' },
  '/products/rfid-mapping': { group: 'Product Management', page: 'RFID Tag Mapping' },
  '/products/performance': { group: 'Product Management', page: 'Product Performance' },
  '/products/most-interacted': { group: 'Product Management', page: 'Most Interacted Products' },
  '/products/least-interacted': { group: 'Product Management', page: 'Least Interacted Products' },
  '/products/ranking': { group: 'Product Management', page: 'Product Ranking' },
  '/products/compare': { group: 'Product Management', page: 'Compare SKUs' },
  '/products/sizes': { group: 'Product Management', page: 'Size Analysis' },
  '/products/colours': { group: 'Product Management', page: 'Sizes & Colours' },

  '/stores/overview': { group: 'Store Analytics', page: 'Store Overview' },
  '/stores/zones': { group: 'Store Analytics', page: 'Store Zones' },
  '/stores/zone-performance': { group: 'Store Analytics', page: 'Zone Performance' },
  '/stores/heatmap': { group: 'Store Analytics', page: 'Zone Heatmap' },
  '/stores/movement': { group: 'Store Analytics', page: 'Garment Movement' },
  '/stores/layout': { group: 'Store Analytics', page: 'Store Layout Analytics' },
  '/bi/daily': { group: 'Store Analytics', page: 'Engagement Trends' },
  '/bi/weekly': { group: 'Store Analytics', page: 'Weekly Trends' },
  '/bi/monthly': { group: 'Store Analytics', page: 'Monthly Trends' },
  '/bi/peak-hours': { group: 'Store Analytics', page: 'Peak Hours & Trends' },
  '/bi/insights': { group: 'Store Analytics', page: 'Analytical Insights' },
  '/bi/comparative': { group: 'Store Analytics', page: 'Boutique Comparison' },
  '/overhead-rfid': { group: 'Store Analytics', page: 'Overhead RFID (ZX-OH)' },

  '/reports/daily': { group: 'Reports', page: 'Daily Reports' },
  '/reports/weekly': { group: 'Reports', page: 'Weekly Reports' },
  '/reports/monthly': { group: 'Reports', page: 'Monthly Reports' },
  '/reports/product': { group: 'Reports', page: 'Product Reports' },
  '/reports/store': { group: 'Reports', page: 'Zone Reports' },
  '/reports/custom': { group: 'Reports', page: 'Custom Reports' },
  '/reports/history': { group: 'Reports', page: 'Export History' },

  '/admin/users': { group: 'Administration', page: 'User Management' },
  '/admin/roles': { group: 'Administration', page: 'Roles & Permissions' },
  '/admin/stores': { group: 'Administration', page: 'Boutiques & Zones' },
  '/admin/devices': { group: 'Administration', page: 'RFID Devices' },
  '/admin/audit-logs': { group: 'Administration', page: 'Audit Logs' },
  '/admin/data-quality': { group: 'Administration', page: 'Data Quality' },
  '/admin/simulation': { group: 'Administration', page: 'Simulation Management' },

  '/settings/general': { group: 'Settings', page: 'General & Boutique' },
  '/settings/profile': { group: 'Settings', page: 'My Profile' },
  '/settings/notifications': { group: 'Settings', page: 'Notification Settings' },
  '/settings/analytics': { group: 'Settings', page: 'Analytics Rules' },
  '/settings/rfid': { group: 'Settings', page: 'RFID & Notifications' },
  '/settings/retention': { group: 'Settings', page: 'Retention & Security' },
  '/settings/security': { group: 'Settings', page: 'Security Settings' },
};

export function findBreadcrumb(pathname) {
  return ROUTE_META[pathname] || { group: 'Overview', page: 'Executive Overview' };
}
