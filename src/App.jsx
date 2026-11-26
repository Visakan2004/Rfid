import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { FilterProvider } from './context/FilterContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import Layout from './components/Layout.jsx';
import { NoPermissionState, SkeletonDashboard } from './components/ui.jsx';
import LoginPage from './pages/LoginPage.jsx';

const ExecutiveDashboard = lazy(() => import('./pages/ExecutiveDashboard.jsx'));
const LiveActivityPage = lazy(() => import('./pages/LiveActivityPage.jsx'));
const KpisPage = lazy(() => import('./pages/KpisPage.jsx'));
const RfidManagementPage = lazy(() => import('./pages/RfidManagementPage.jsx'));
const InteractionAnalyticsPage = lazy(() => import('./pages/InteractionAnalyticsPage.jsx'));
const ProductIntelligencePage = lazy(() => import('./pages/ProductIntelligencePage.jsx'));
const StoreIntelligencePage = lazy(() => import('./pages/StoreIntelligencePage.jsx'));
const BusinessIntelligencePage = lazy(() => import('./pages/BusinessIntelligencePage.jsx'));
const DepartmentAnalyticsPage = lazy(() => import('./pages/DepartmentAnalyticsPage.jsx'));
const OverheadRfidIntelligencePage = lazy(() => import('./pages/OverheadRfidIntelligencePage.jsx'));
const ReportsPage = lazy(() => import('./pages/ReportsPage.jsx'));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'));

function ProtectedShell({ perm = null, children }) {
  const { user, loading, hasPermission } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] p-8 max-w-[1440px] mx-auto">
        <SkeletonDashboard />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (perm && !hasPermission(perm)) {
    return (
      <Layout>
        <NoPermissionState roleName={user.primaryRole} permission={perm} />
      </Layout>
    );
  }

  return (
    <Layout>
      <Suspense fallback={<SkeletonDashboard />}>{children}</Suspense>
    </Layout>
  );
}

function PublicOnlyLogin() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen bg-[#F8FAFC]" />;
  }
  if (user) {
    return <Navigate to="/dashboard" replace />;
  }
  return <LoginPage />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <FilterProvider>
            <Routes>
              <Route path="/login" element={<PublicOnlyLogin />} />

              {/* 1. Overview */}
              <Route path="/dashboard" element={<ProtectedShell perm="dashboard.view"><ExecutiveDashboard /></ProtectedShell>} />
              <Route path="/live" element={<ProtectedShell perm="rfid.view"><LiveActivityPage /></ProtectedShell>} />
              <Route path="/kpis" element={<ProtectedShell perm="dashboard.view"><KpisPage /></ProtectedShell>} />

              {/* 2. RFID Management */}
              <Route path="/rfid/readers" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="readers" /></ProtectedShell>} />
              <Route path="/rfid/tags" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="tags" /></ProtectedShell>} />
              <Route path="/rfid/events" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="events" /></ProtectedShell>} />
              <Route path="/rfid/health" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="health" /></ProtectedShell>} />
              <Route path="/rfid/config" element={<ProtectedShell perm="rfid.manage"><RfidManagementPage mode="config" /></ProtectedShell>} />
              <Route path="/rfid/status" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="status" /></ProtectedShell>} />

              {/* 3. Customer Analysis (7 focused analytical areas) */}
              <Route path="/analytics/overview" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="overview" /></ProtectedShell>} />
              <Route path="/analytics/preferences" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="preferences" /></ProtectedShell>} />
              <Route path="/analytics/sessions" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="sessions" /></ProtectedShell>} />
              <Route path="/analytics/product-engagement" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="product-engagement" /></ProtectedShell>} />
              <Route path="/analytics/duration" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="duration" /></ProtectedShell>} />
              <Route path="/analytics/repeat" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="repeat" /></ProtectedShell>} />
              <Route path="/analytics/departments" element={<ProtectedShell perm="analytics.view"><DepartmentAnalyticsPage /></ProtectedShell>} />
              <Route path="/analytics/visit-trends" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="visit-trends" /></ProtectedShell>} />
              <Route path="/analytics/funnel" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="funnel" /></ProtectedShell>} />

              {/* 4. Product & Category Management */}
              <Route path="/admin/products" element={<ProtectedShell perm="products.view"><AdminPage mode="products" /></ProtectedShell>} />
              <Route path="/admin/products/men" element={<ProtectedShell perm="products.view"><AdminPage mode="products" defaultDepartment="men" /></ProtectedShell>} />
              <Route path="/admin/products/women" element={<ProtectedShell perm="products.view"><AdminPage mode="products" defaultDepartment="women" /></ProtectedShell>} />
              <Route path="/admin/categories" element={<ProtectedShell perm="products.view"><AdminPage mode="categories" /></ProtectedShell>} />
              <Route path="/products/rfid-mapping" element={<ProtectedShell perm="rfid.view"><RfidManagementPage mode="tags" /></ProtectedShell>} />
              <Route path="/overhead-rfid" element={<ProtectedShell perm="analytics.view"><OverheadRfidIntelligencePage /></ProtectedShell>} />
              <Route path="/products/performance" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="performance" /></ProtectedShell>} />
              <Route path="/products/sizes" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="sizes" /></ProtectedShell>} />
              <Route path="/products/colours" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="colours" /></ProtectedShell>} />
              <Route path="/products/most-interacted" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="most-interacted" /></ProtectedShell>} />
              <Route path="/products/least-interacted" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="least-interacted" /></ProtectedShell>} />
              <Route path="/products/compare" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="compare" /></ProtectedShell>} />
              <Route path="/products/ranking" element={<ProtectedShell perm="products.view"><ProductIntelligencePage mode="ranking" /></ProtectedShell>} />

              {/* 5. Fashion Analytics & Boutique Zones */}
              <Route path="/bi/daily" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="daily" /></ProtectedShell>} />
              <Route path="/bi/weekly" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="weekly" /></ProtectedShell>} />
              <Route path="/bi/monthly" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="monthly" /></ProtectedShell>} />
              <Route path="/bi/peak-hours" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="peak-hours" /></ProtectedShell>} />
              <Route path="/bi/conversion" element={<ProtectedShell perm="analytics.view"><InteractionAnalyticsPage mode="funnel" /></ProtectedShell>} />
              <Route path="/bi/insights" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="insights" /></ProtectedShell>} />
              <Route path="/bi/comparative" element={<ProtectedShell perm="analytics.view"><BusinessIntelligencePage mode="comparative" /></ProtectedShell>} />

              <Route path="/stores/overview" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="overview" /></ProtectedShell>} />
              <Route path="/stores/zones" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="zones" /></ProtectedShell>} />
              <Route path="/stores/zone-performance" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="zone-performance" /></ProtectedShell>} />
              <Route path="/stores/heatmap" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="heatmap" /></ProtectedShell>} />
              <Route path="/stores/movement" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="movement" /></ProtectedShell>} />
              <Route path="/stores/layout" element={<ProtectedShell perm="stores.view"><StoreIntelligencePage mode="layout" /></ProtectedShell>} />

              {/* 6. Reports */}
              <Route path="/reports/daily" element={<ProtectedShell perm="reports.view"><ReportsPage mode="daily" /></ProtectedShell>} />
              <Route path="/reports/weekly" element={<ProtectedShell perm="reports.view"><ReportsPage mode="weekly" /></ProtectedShell>} />
              <Route path="/reports/monthly" element={<ProtectedShell perm="reports.view"><ReportsPage mode="monthly" /></ProtectedShell>} />
              <Route path="/reports/product" element={<ProtectedShell perm="reports.view"><ReportsPage mode="product" /></ProtectedShell>} />
              <Route path="/reports/store" element={<ProtectedShell perm="reports.view"><ReportsPage mode="store" /></ProtectedShell>} />
              <Route path="/reports/custom" element={<ProtectedShell perm="reports.view"><ReportsPage mode="custom" /></ProtectedShell>} />
              <Route path="/reports/history" element={<ProtectedShell perm="reports.view"><ReportsPage mode="history" /></ProtectedShell>} />

              {/* 7. Administration */}
              <Route path="/admin/users" element={<ProtectedShell perm="admin.users"><AdminPage mode="users" /></ProtectedShell>} />
              <Route path="/admin/roles" element={<ProtectedShell perm="admin.roles"><AdminPage mode="roles" /></ProtectedShell>} />
              <Route path="/admin/stores" element={<ProtectedShell perm="stores.manage"><AdminPage mode="stores" /></ProtectedShell>} />
              <Route path="/admin/devices" element={<ProtectedShell perm="rfid.manage"><RfidManagementPage mode="readers" /></ProtectedShell>} />
              <Route path="/admin/audit-logs" element={<ProtectedShell perm="admin.audit"><AdminPage mode="audit-logs" /></ProtectedShell>} />
              <Route path="/admin/data-quality" element={<ProtectedShell perm="rfid.view"><AdminPage mode="data-quality" /></ProtectedShell>} />
              <Route path="/admin/simulation" element={<ProtectedShell perm="rfid.ingest"><AdminPage mode="simulation" /></ProtectedShell>} />

              {/* Settings */}
              <Route path="/settings/general" element={<ProtectedShell perm="settings.view"><SettingsPage mode="general" /></ProtectedShell>} />
              <Route path="/settings/profile" element={<ProtectedShell><SettingsPage mode="profile" /></ProtectedShell>} />
              <Route path="/settings/notifications" element={<ProtectedShell perm="settings.view"><SettingsPage mode="notifications" /></ProtectedShell>} />
              <Route path="/settings/analytics" element={<ProtectedShell perm="settings.view"><SettingsPage mode="analytics" /></ProtectedShell>} />
              <Route path="/settings/rfid" element={<ProtectedShell perm="settings.view"><SettingsPage mode="rfid" /></ProtectedShell>} />
              <Route path="/settings/retention" element={<ProtectedShell perm="settings.manage"><SettingsPage mode="retention" /></ProtectedShell>} />
              <Route path="/settings/security" element={<ProtectedShell perm="settings.manage"><SettingsPage mode="security" /></ProtectedShell>} />

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </FilterProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
