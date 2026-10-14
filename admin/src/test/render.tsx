import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@clinic/ui';
import { AuthProvider } from '../context/AuthContext';
import { StepUpProvider } from '../components/StepUpDialog';
import type { PlatformAdmin } from '../api/auth';

export const owner: PlatformAdmin = { id: 'a-1', name: 'Olivia Owner', email: 'olivia@platform.test', role: 'platform_owner', status: 'active' };

/**
 * Renders a page inside a memory router, the toast and step-up providers and an auth provider that starts signed in as
 * `admin` (or signed out with `null`) — the real bootstrap would call the API.
 */
export const renderPage = (
  ui: ReactElement,
  { route = '/', path = '/', admin = owner, extraRoutes }: { route?: string | { pathname: string; state?: unknown }; path?: string; admin?: PlatformAdmin | null; extraRoutes?: ReactNode } = {}
) =>
  render(
    <AuthProvider bootstrap={{ admin }}>
      <ToastProvider>
        <StepUpProvider>
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path={path} element={ui} />
              {extraRoutes}
            </Routes>
          </MemoryRouter>
        </StepUpProvider>
      </ToastProvider>
    </AuthProvider>
  );
