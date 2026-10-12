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

/** The landing page after sign-in: the first screen the role may open. */
function Home() {
  const { can } = useAuth();
  return <Navigate to={can('admins:manage') ? '/admins' : can('audit:read') ? '/audit' : '/account'} replace />;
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
