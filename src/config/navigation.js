import {
  Box,
  BrainCircuit,
  LayoutGrid,
  Radio,
  Settings,
  Shield,
  Shirt,
} from 'lucide-react';

/**
 * Six-module Primary Navigation (flat single-level sidebar links; no nested submenus).
 * Administration and Settings are surfaced cleanly in the User Profile menu based on permissions.
 */
export const MAIN_NAV = [
  {
    id: 'overview',
    label: 'Overview',
    path: '/dashboard',
    icon: LayoutGrid,
    perm: 'dashboard.view',
    matchPrefixes: ['/dashboard'],
  },
  {
    id: 'rfid',
    label: 'RFID',
    path: '/rfid',
    icon: Radio,
    perm: 'rfid.view',
    matchPrefixes: ['/rfid'],
  },
  {
    id: '3d_store',
    label: '3D Store',
    path: '/3d-store',
    icon: Box,
    perm: 'stores.view',
    matchPrefixes: ['/3d-store'],
  },
  {
    id: 'product_management',
    label: 'Product Management',
    path: '/admin/products',
    icon: Shirt,
    perm: 'products.view',
    matchPrefixes: ['/admin/products', '/admin/categories', '/admin/datasets', '/products/'],
  },
  {
    id: 'ai_intelligence',
    label: 'AI Store Intelligence',
    path: '/ai-intelligence',
    icon: BrainCircuit,
    perm: 'analytics.view',
    matchPrefixes: ['/ai-intelligence'],
  },
];

/**
 * Contextual page-level tabs rendered inside each of the 6 primary modules and Profile sections.
 */
export const SECTION_TABS = {
  overview: [
    { label: 'Executive Overview', path: '/dashboard', perm: 'dashboard.view' },
  ],
  rfid: [
    { label: 'Skanixa ZX-OH', path: '/rfid/zx-oh', perm: 'rfid.view' },
    { label: 'RFID Smart Mirror', path: '/rfid/smart-mirror', perm: 'rfid.view' },
  ],
  // Strictly the 7 Product Interactions areas (garment-level, privacy-compliant)
  product_interactions: [
    { label: 'Product Engagement', path: '/analytics/overview', perm: 'analytics.view' },
    { label: 'Product Preferences', path: '/analytics/preferences', perm: 'analytics.view' },
    { label: 'Interaction Duration', path: '/analytics/duration', perm: 'analytics.view' },
    { label: 'Shopping Behaviour', path: '/analytics/sessions', perm: 'analytics.view' },
    { label: 'Repeat Engagement', path: '/analytics/repeat', perm: 'analytics.view' },
    { label: 'Engagement Segmentation', path: '/analytics/product-engagement', perm: 'analytics.view' },
    { label: 'Product Journey', path: '/analytics/funnel', perm: 'analytics.view' },
  ],
  product_management: [
    { label: 'Product Catalog', path: '/admin/products', perm: 'products.view' },
    { label: "Men's Collection", path: '/admin/products/men', perm: 'products.view' },
    { label: "Women's Collection", path: '/admin/products/women', perm: 'products.view' },
    { label: 'Product Performance', path: '/products/performance', perm: 'products.view' },
    { label: 'Sizes & Colours', path: '/products/colours', perm: 'products.view' },
    { label: 'Categories', path: '/admin/categories', perm: 'products.view' },
    { label: 'Dataset Management', path: '/admin/datasets', perm: 'datasets.view' },
  ],
  store_analytics: [
    { label: 'Store Overview', path: '/stores/overview', perm: 'stores.view' },
    { label: 'Zone Activity', path: '/stores/zone-performance', perm: 'stores.view' },
    { label: 'Product Movement', path: '/stores/movement', perm: 'stores.view' },
    { label: 'Zone Heatmap', path: '/stores/heatmap', perm: 'stores.view' },
    { label: 'Time-Based Activity', path: '/bi/peak-hours', perm: 'analytics.view' },
  ],
  reports: [
    { label: 'Custom Reports', path: '/reports/custom', perm: 'reports.view' },
    { label: 'Daily Reports', path: '/reports/daily', perm: 'reports.view' },
    { label: 'Weekly Reports', path: '/reports/weekly', perm: 'reports.view' },
    { label: 'Monthly Reports', path: '/reports/monthly', perm: 'reports.view' },
    { label: 'Product & Zone', path: '/reports/product', perm: 'reports.view' },
    { label: 'Outcomes & Simulation', path: '/reports/simulation', perm: 'reports.view' },
    { label: 'Export History', path: '/reports/history', perm: 'reports.view' },
  ],
  administration: [
    { label: 'Users', path: '/admin/users', perm: 'admin.users' },
    { label: 'Roles & Permissions', path: '/admin/roles', perm: 'admin.roles' },
    { label: 'Stores & Zones', path: '/admin/stores', perm: 'stores.manage' },
    { label: 'Audit Logs', path: '/admin/audit-logs', perm: 'admin.audit' },
    { label: 'Database Backups', path: '/admin/backups', perm: 'settings.manage' },
    { label: 'Data Quality', path: '/admin/data-quality', perm: 'rfid.view' },
    { label: 'Dataset Management', path: '/admin/datasets', perm: 'datasets.view' },
    { label: 'Simulation Studio', path: '/admin/simulation', perm: 'rfid.ingest' },
  ],
  settings: [
    { label: 'General & Store', path: '/settings/general', perm: 'settings.view' },
    { label: 'POS Integration', path: '/settings/pos', perm: 'settings.view' },
    { label: 'Analytics Rules', path: '/settings/analytics', perm: 'settings.view' },
    { label: 'RFID & Signal Loss', path: '/settings/rfid', perm: 'settings.view' },
    { label: 'Retention & Security', path: '/settings/retention', perm: 'settings.manage' },
    { label: 'My Profile', path: '/settings/profile', perm: null },
  ],
};

// Preserve compatibility alias for any legacy references
SECTION_TABS.customer_analysis = SECTION_TABS.product_interactions;

export const ADMIN_NAV = {
  id: 'administration',
  label: 'Administration',
  icon: Shield,
  items: [
    { label: 'Users & Access', path: '/admin/users', perm: 'admin.users' },
    { label: 'Roles & Permissions', path: '/admin/roles', perm: 'admin.roles' },
    { label: 'Stores & Zones', path: '/admin/stores', perm: 'stores.manage' },
    { label: 'Data Quality', path: '/admin/data-quality', perm: 'rfid.view' },
    { label: 'Dataset Management', path: '/admin/datasets', perm: 'datasets.view' },
    { label: 'Simulation Studio', path: '/admin/simulation', perm: 'rfid.ingest' },
    { label: 'Database Backups', path: '/admin/backups', perm: 'settings.manage' },
    { label: 'Reports & Exports', path: '/reports/custom', perm: 'reports.view' },
    { label: 'Audit Logs', path: '/admin/audit-logs', perm: 'admin.audit' },
  ],
};

export const SETTINGS_NAV = {
  id: 'settings',
  label: 'Settings',
  icon: Settings,
  items: [
    { label: 'General & Store Settings', path: '/settings/general', perm: 'settings.view' },
    { label: 'POS Integration', path: '/settings/pos', perm: 'settings.view' },
    { label: 'Analytics & Outcome Rules', path: '/settings/analytics', perm: 'settings.view' },
    { label: 'RFID & Signal-Loss Rules', path: '/settings/rfid', perm: 'settings.view' },
    { label: 'Retention & Security', path: '/settings/retention', perm: 'settings.manage' },
    { label: 'My Profile', path: '/settings/profile', perm: null },
  ],
};

export const SIDEBAR_MENUS = MAIN_NAV;

const ROUTE_META = {
  '/dashboard': { group: 'Overview', page: 'Executive Overview' },

  '/rfid': { group: 'RFID', page: 'RFID Device Center' },
  '/rfid/zx-oh': { group: 'RFID', page: 'Skanixa ZX-OH' },
  '/rfid/smart-mirror': { group: 'RFID', page: 'RFID Smart Mirror' },
  '/3d-store': { group: '3D Store', page: '3D Store' },
  '/ai-intelligence': { group: 'AI Store Intelligence', page: 'AI Store Intelligence' },

  '/analytics/overview': { group: 'Product Interactions', page: 'Product Engagement' },
  '/analytics/preferences': { group: 'Product Interactions', page: 'Product Preferences' },
  '/analytics/duration': { group: 'Product Interactions', page: 'Interaction Duration' },
  '/analytics/sessions': { group: 'Product Interactions', page: 'Shopping Behaviour' },
  '/analytics/repeat': { group: 'Product Interactions', page: 'Repeat Engagement' },
  '/analytics/product-engagement': { group: 'Product Interactions', page: 'Engagement Segmentation' },
  '/analytics/funnel': { group: 'Product Interactions', page: 'Product Journey' },
  '/analytics/departments': { group: 'Product Interactions', page: "Men's vs Women's Analytics" },
  '/analytics/sales': { group: 'Product Interactions', page: 'Sales & POS Conversion' },
  '/analytics/visit-trends': { group: 'Product Interactions', page: 'Interaction Trends' },

  '/admin/products': { group: 'Product Management', page: 'Product Catalog' },
  '/admin/products/men': { group: 'Product Management', page: "Men's Collection" },
  '/admin/products/women': { group: 'Product Management', page: "Women's Collection" },
  '/admin/categories': { group: 'Product Management', page: 'Categories' },
  '/admin/datasets': { group: 'Product Management', page: 'Dataset Management' },
  '/products/rfid-mapping': { group: 'Product Management', page: 'RFID EPC Mapping' },
  '/products/performance': { group: 'Product Management', page: 'Product Performance' },
  '/products/most-interacted': { group: 'Product Management', page: 'Most Interacted Products' },
  '/products/least-interacted': { group: 'Product Management', page: 'Least Interacted Products' },
  '/products/ranking': { group: 'Product Management', page: 'Product Ranking' },
  '/products/compare': { group: 'Product Management', page: 'Compare SKUs' },
  '/products/sizes': { group: 'Product Management', page: 'Size Analysis' },
  '/products/colours': { group: 'Product Management', page: 'Sizes & Colours' },

  '/stores/overview': { group: 'Store Analytics', page: 'Store Overview' },
  '/stores/digital-twin': { group: 'Store Analytics', page: '3D Digital Twin' },
  '/stores/zones': { group: 'Store Analytics', page: 'Store Zones' },
  '/stores/zone-performance': { group: 'Store Analytics', page: 'Zone Activity' },
  '/stores/heatmap': { group: 'Store Analytics', page: 'Zone Heatmap' },
  '/stores/movement': { group: 'Store Analytics', page: 'Product Movement' },
  '/stores/layout': { group: 'Store Analytics', page: 'Store Layout Analytics' },
  '/bi/daily': { group: 'Store Analytics', page: 'Engagement Trends' },
  '/bi/weekly': { group: 'Store Analytics', page: 'Weekly Trends' },
  '/bi/monthly': { group: 'Store Analytics', page: 'Monthly Trends' },
  '/bi/peak-hours': { group: 'Store Analytics', page: 'Time-Based Activity' },
  '/bi/insights': { group: 'Store Analytics', page: 'Analytical Insights' },

  '/reports/daily': { group: 'Reports', page: 'Daily Reports' },
  '/reports/weekly': { group: 'Reports', page: 'Weekly Reports' },
  '/reports/monthly': { group: 'Reports', page: 'Monthly Reports' },
  '/reports/product': { group: 'Reports', page: 'Product Performance' },
  '/reports/store': { group: 'Reports', page: 'Zone Performance' },
  '/reports/simulation': { group: 'Reports', page: 'Outcomes & Simulation' },
  '/reports/custom': { group: 'Reports', page: 'Custom Reports' },
  '/reports/history': { group: 'Reports', page: 'Export History' },

  '/admin/users': { group: 'Administration', page: 'User Management' },
  '/admin/roles': { group: 'Administration', page: 'Roles & Permissions' },
  '/admin/stores': { group: 'Administration', page: 'Stores & Zones' },
  '/admin/devices': { group: 'Administration', page: 'RFID Devices' },
  '/admin/audit-logs': { group: 'Administration', page: 'Audit Logs' },
  '/admin/backups': { group: 'Administration', page: 'Database Backups' },
  '/admin/data-quality': { group: 'Administration', page: 'Data Quality' },
  '/admin/simulation': { group: 'Administration', page: 'Simulation Studio' },

  '/settings/general': { group: 'Settings', page: 'General & Store' },
  '/settings/pos': { group: 'Settings', page: 'POS Integration' },
  '/settings/profile': { group: 'Settings', page: 'My Profile' },
  '/settings/notifications': { group: 'Settings', page: 'Notification Settings' },
  '/settings/analytics': { group: 'Settings', page: 'Analytics Rules' },
  '/settings/rfid': { group: 'Settings', page: 'RFID & Signal Loss' },
  '/settings/retention': { group: 'Settings', page: 'Retention & Security' },
  '/settings/security': { group: 'Settings', page: 'Security Settings' },
};

export function findBreadcrumb(pathname) {
  return ROUTE_META[pathname] || { group: 'Overview', page: 'Executive Overview' };
}
