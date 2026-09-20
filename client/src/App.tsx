import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import MainLayout from './layout/MainLayout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import AdminUsers from './pages/AdminUsers';
import AdminOrg from './pages/AdminOrg';
import PatientsList from './pages/PatientsList';
import AddPatient from './pages/AddPatient';
import PatientProfile from './pages/PatientProfile';
import axios from 'axios';
import { useTranslation } from 'react-i18next';

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      
      <Route path="/" element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="patients" element={<PatientsList />} />
        <Route path="patients/new" element={<AddPatient />} />
        <Route path="patients/:id" element={<PatientProfile />} />
        <Route path="admin/users" element={<AdminUsers />} />
        <Route path="admin/org" element={<AdminOrg />} />
      </Route>
    </Routes>
  );
}

function App() {
  const { i18n } = useTranslation();

  React.useEffect(() => {
    // Globally set the Accept-Language header for all axios requests
    axios.defaults.headers.common['Accept-Language'] = i18n.language;
  }, [i18n.language]);

  React.useEffect(() => {
    // Auto-unwrap standardized response envelope { status, message, data }
    // so all frontend code can keep reading res.data directly
    const responseInterceptor = axios.interceptors.response.use(
      (response) => {
        if (response.data && typeof response.data === 'object' && 'status' in response.data && 'data' in response.data) {
          response.data = response.data.data;
        }
        return response;
      },
      (error) => {
        // Normalize error messages from the envelope
        if (error.response?.data?.message) {
          error.message = error.response.data.message;
        }
        return Promise.reject(error);
      }
    );
    return () => axios.interceptors.response.eject(responseInterceptor);
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
