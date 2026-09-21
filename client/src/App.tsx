import type { ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './components/ui';
import AppShell from './layout/AppShell';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import AdminUsers from './pages/AdminUsers';
import AdminOrg from './pages/AdminOrg';
import PatientsList from './pages/PatientsList';
import AddPatient from './pages/AddPatient';
import PatientProfile from './pages/PatientProfile';
import Gallery from './pages/dev/Gallery';

const ProtectedRoute = ({ children }: { children: ReactNode }) => {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="patients" element={<PatientsList />} />
        <Route path="patients/new" element={<AddPatient />} />
        <Route path="patients/:id" element={<PatientProfile />} />
        <Route path="admin/users" element={<AdminUsers />} />
        <Route path="admin/org" element={<AdminOrg />} />
        {/* Developer-only component gallery (not linked from navigation). */}
        <Route path="dev/gallery" element={<Gallery />} />
      </Route>
    </Routes>
  );
}

// Language header, auth header and envelope handling live in src/api/client.ts.
function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
