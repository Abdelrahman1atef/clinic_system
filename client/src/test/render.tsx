import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { adminUser } from './mocks/api';

/** Renders a page inside the router and an authenticated AuthProvider. */
export const renderPage = (
  ui: ReactElement,
  { route = '/', path = '/', extraRoutes, user = adminUser }: { route?: string; path?: string; extraRoutes?: ReactNode; user?: typeof adminUser } = {}
) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify(user));
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path={path} element={ui} />
          {extraRoutes}
        </Routes>
      </MemoryRouter>
    </AuthProvider>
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
