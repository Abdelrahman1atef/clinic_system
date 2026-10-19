import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@clinic/ui';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StepUpProvider } from './components/StepUpDialog';
import RequireAuth from './components/RequireAuth';
import AppShell from './layout/AppShell';
import SignIn from './pages/SignIn';
import FactorSetup from './pages/FactorSetup';
import AcceptInvite from './pages/AcceptInvite';
import MyAccount from './pages/MyAccount';
import Admins from './pages/Admins';
import AuditLog from './pages/AuditLog';
import Overview from './pages/Overview';
import Tenants from './pages/Tenants';
import Tenant from './pages/Tenant';
import TenantCreate from './pages/TenantCreate';
import StaffSearch from './pages/StaffSearch';
import Health from './pages/Health';
import Plans from './pages/Plans';
import FeatureFlags from './pages/FeatureFlags';
import Specialties from './pages/Specialties';
import Leads from './pages/Leads';
import Demand from './pages/Demand';
import Funnel from './pages/Funnel';
import Announcements from './pages/Announcements';
import LeadNew from './pages/LeadNew';
import Lead from './pages/Lead';
import Settings from './pages/Settings';
import SupportSessions from './pages/SupportSessions';
import Subscriptions from './pages/Subscriptions';
import Subscription from './pages/Subscription';
import PlatformInvoices from './pages/PlatformInvoices';
import PlatformInvoice from './pages/PlatformInvoice';
import Revenue from './pages/Revenue';

/** The landing page after sign-in: the overview (every role may read it). */
function Home() {
  const { can } = useAuth();
  return can('overview:read') ? <Overview /> : <Navigate to="/account" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/factor-setup" element={<FactorSetup />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route
          path="/tenants"
          element={
            <RequireAuth permission="tenants:read">
              <Tenants />
            </RequireAuth>
          }
        />
        <Route
          path="/tenants/new"
          element={
            <RequireAuth permission="tenants:create">
              <TenantCreate />
            </RequireAuth>
          }
        />
        <Route
          path="/tenants/:id"
          element={
            <RequireAuth permission="tenants:read">
              <Tenant />
            </RequireAuth>
          }
        />
        <Route
          path="/plans"
          element={
            <RequireAuth permission="plans:read">
              <Plans />
            </RequireAuth>
          }
        />
        <Route
          path="/feature-flags"
          element={
            <RequireAuth permission="plans:read">
              <FeatureFlags />
            </RequireAuth>
          }
        />
        <Route
          path="/leads"
          element={
            <RequireAuth permission="leads:read">
              <Leads />
            </RequireAuth>
          }
        />
        <Route
          path="/leads/new"
          element={
            <RequireAuth permission="leads:write">
              <LeadNew />
            </RequireAuth>
          }
        />
        <Route
          path="/leads/:id"
          element={
            <RequireAuth permission="leads:read">
              <Lead />
            </RequireAuth>
          }
        />
        <Route
          path="/demand"
          element={
            <RequireAuth permission="demand:read">
              <Demand />
            </RequireAuth>
          }
        />
        <Route
          path="/funnel"
          element={
            <RequireAuth permission="demand:read">
              <Funnel />
            </RequireAuth>
          }
        />
        <Route
          path="/announcements"
          element={
            <RequireAuth permission="announcements:write">
              <Announcements />
            </RequireAuth>
          }
        />
        <Route
          path="/specialties"
          element={
            <RequireAuth permission="registry:read">
              <Specialties />
            </RequireAuth>
          }
        />
        <Route
          path="/staff"
          element={
            <RequireAuth permission="support:act">
              <StaffSearch />
            </RequireAuth>
          }
        />
        <Route
          path="/support-sessions"
          element={
            <RequireAuth permission="support:read_only">
              <SupportSessions />
            </RequireAuth>
          }
        />
        <Route
          path="/health"
          element={
            <RequireAuth permission="health:read">
              <Health />
            </RequireAuth>
          }
        />
        <Route
          path="/admins"
          element={
            <RequireAuth permission="admins:manage">
              <Admins />
            </RequireAuth>
          }
        />
        <Route
          path="/audit"
          element={
            <RequireAuth permission="audit:read">
              <AuditLog />
            </RequireAuth>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireAuth permission="settings:write">
              <Settings />
            </RequireAuth>
          }
        />
        <Route
          path="/subscriptions"
          element={
            <RequireAuth permission="billing:read">
              <Subscriptions />
            </RequireAuth>
          }
        />
        <Route
          path="/subscriptions/:id"
          element={
            <RequireAuth permission="billing:read">
              <Subscription />
            </RequireAuth>
          }
        />
        <Route
          path="/platform-invoices"
          element={
            <RequireAuth permission="billing:read">
              <PlatformInvoices />
            </RequireAuth>
          }
        />
        <Route
          path="/platform-invoices/:id"
          element={
            <RequireAuth permission="billing:read">
              <PlatformInvoice />
            </RequireAuth>
          }
        />
        <Route
          path="/revenue"
          element={
            <RequireAuth permission="revenue:read">
              <Revenue />
            </RequireAuth>
          }
        />
        <Route path="/account" element={<MyAccount />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <StepUpProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </StepUpProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
