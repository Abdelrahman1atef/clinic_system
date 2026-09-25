import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { adminUser } from './mocks/api';

/** Renders a page inside the router and an authenticated AuthProvider.
 * Wrapped in ToastProvider — App.tsx does this for every real page (ErrorBoundary -> ToastProvider ->
 * Router), so any component that calls useToast() works the same way here as it does in production. */
export const renderPage = (
  ui: ReactElement,
  { route = '/', path = '/', extraRoutes, user = adminUser }: { route?: string; path?: string; extraRoutes?: ReactNode; user?: typeof adminUser } = {}
) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify(user));
  return render(
    <ToastProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path={path} element={ui} />
            {extraRoutes}
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ToastProvider>
  );
};

export const renderAnonymous = (ui: ReactElement, route = '/') => {
  localStorage.clear();
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
};
