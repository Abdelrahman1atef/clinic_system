import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Skeleton, ToastProvider } from '@clinic/ui';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StepUpProvider } from './components/StepUpDialog';
import RequireAuth from './components/RequireAuth';
import AppShell from './layout/AppShell';
import SignIn from './pages/SignIn';

// 026 (FR-040): every page but the sign-in form is a route-level chunk, so a first visit downloads the shell, not the console.
const MyAccount = lazy(() => import('./pages/MyAccount'));
const Admins = lazy(() => import('./pages/Admins'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const Overview = lazy(() => import('./pages/Overview'));
const Tenants = lazy(() => import('./pages/Tenants'));
const Tenant = lazy(() => import('./pages/Tenant'));
const TenantCreate = lazy(() => import('./pages/TenantCreate'));
const StaffSearch = lazy(() => import('./pages/StaffSearch'));
const Health = lazy(() => import('./pages/Health'));
const Plans = lazy(() => import('./pages/Plans'));
const FeatureFlags = lazy(() => import('./pages/FeatureFlags'));
const Specialties = lazy(() => import('./pages/Specialties'));
const Leads = lazy(() => import('./pages/Leads'));
const Demand = lazy(() => import('./pages/Demand'));
const Funnel = lazy(() => import('./pages/Funnel'));
const Announcements = lazy(() => import('./pages/Announcements'));
const LeadNew = lazy(() => import('./pages/LeadNew'));
const Lead = lazy(() => import('./pages/Lead'));
const Settings = lazy(() => import('./pages/Settings'));
const SupportSessions = lazy(() => import('./pages/SupportSessions'));
const Subscriptions = lazy(() => import('./pages/Subscriptions'));
const Subscription = lazy(() => import('./pages/Subscription'));
const PlatformInvoices = lazy(() => import('./pages/PlatformInvoices'));
const PlatformInvoice = lazy(() => import('./pages/PlatformInvoice'));
const Revenue = lazy(() => import('./pages/Revenue'));
const FactorSetup = lazy(() => import('./pages/FactorSetup'));
const AcceptInvite = lazy(() => import('./pages/AcceptInvite'));

/**
 * 026 (FR-040): the first paint of a page that arrives as its own chunk, and never a blank box. Inside the console the frame is already on
 * screen, so the content area gets the same skeleton the route guard shows while the cookie is checked. The two screens outside the frame -
 * MFA enrolment and the invite link - get a line with a word in it: a person arrives there with no context, and an empty white page reads as a
 * broken link rather than as a page on its way.
 */
export function PageLoading({ full = false }: { full?: boolean }) {
  const { t } = useTranslation();
  if (!full) {
    return (
      <div className="p-ds-7">
        <Skeleton className="h-8 w-48" />
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="flex min-h-dvh items-center justify-center gap-ds-3 bg-bg px-ds-5 text-md text-text-secondary">
      <Skeleton variant="circle" className="h-5 w-5" />
      {t('common.loading')}
    </div>
  );
}

/** The landing page after sign-in: the overview (every role may read it). */
function Home() {
  const { can } = useAuth();
  return can('overview:read') ? <Overview /> : <Navigate to="/account" replace />;
}

export function AppRoutes() {
  return (
    // The nearest boundary wins: a page inside the console suspends to `AppShell`'s own, which keeps the header and the menu; the two routes
    // outside it - and only those - fall back to this one.
    <Suspense fallback={<PageLoading full />}>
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
    </Suspense>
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
