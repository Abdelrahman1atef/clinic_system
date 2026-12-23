import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { adminUser } from './mocks/api';
import type { SupportContact } from '../api/auth';

/** A memory data router with the same catch-all shape as App.tsx (013 R1), so hooks such as
 * `useBlocker` behave in tests as they do in production. */
const memoryRouter = (routes: ReactNode, entry: string | { pathname: string; search?: string; state?: unknown }) =>
  createMemoryRouter([{ path: '*', element: <Routes>{routes}</Routes> }], { initialEntries: [entry] });

const entryFor = (route: string, state: unknown) => {
  if (state === undefined) return route;
  const [pathname, search] = route.split('?');
  return { pathname, search: search ? `?${search}` : '', state };
};

/**
 * Renders a page inside the router and an authenticated AuthProvider. 026 (R5): `AuthProvider`'s real bootstrap
 * calls `authApi.refresh()` (the cookie), which — being awaited — never resolves perfectly synchronously even
 * when mocked. Tests instead use `AuthProvider`'s `bootstrap` test seam to start already signed in, keeping every
 * existing synchronous assertion true, exactly as the old localStorage-backed session did.
 * Wrapped in ToastProvider — App.tsx does this for every real page (ErrorBoundary -> ToastProvider ->
 * Router), so any component that calls useToast() works the same way here as it does in production.
 */
export const renderPage = (
  ui: ReactElement,
  {
    route = '/',
    path = '/',
    extraRoutes,
    user = adminUser,
    state,
    support = null,
  }: { route?: string; path?: string; extraRoutes?: ReactNode; user?: typeof adminUser; state?: unknown; support?: SupportContact | null } = {}
) => {
  const router = memoryRouter(
    <>
      <Route path={path} element={ui} />
      {extraRoutes}
    </>,
    entryFor(route, state)
  );
  return render(
    <ToastProvider>
      <AuthProvider bootstrap={{ user, support }}>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
};

/** Renders the way a browser does after a reload: the session comes from the API, not from a hand-built user object. The caller mocks `authApi.refresh`
 * and hands back a response shaped like the server's - which is the only way a test can catch a field that is dropped between the two. */
export const renderFromSession = (ui: ReactElement, { route = '/', path = '/' }: { route?: string; path?: string } = {}) => {
  const router = memoryRouter(
    <>
      <Route path={path} element={ui} />
    </>,
    entryFor(route, undefined)
  );
  return render(
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
};

export const renderAnonymous = (ui: ReactElement, route = '/') => {
  const router = memoryRouter(<Route path="*" element={ui} />, route);
  return render(
    <AuthProvider bootstrap={null}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  );
};
