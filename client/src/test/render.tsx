import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { adminUser } from './mocks/api';

/** A memory data router with the same catch-all shape as App.tsx (013 R1), so hooks such as
 * `useBlocker` behave in tests as they do in production. */
const memoryRouter = (routes: ReactNode, entry: string | { pathname: string; search?: string; state?: unknown }) =>
  createMemoryRouter([{ path: '*', element: <Routes>{routes}</Routes> }], { initialEntries: [entry] });

const entryFor = (route: string, state: unknown) => {
  if (state === undefined) return route;
  const [pathname, search] = route.split('?');
  return { pathname, search: search ? `?${search}` : '', state };
};

/** Renders a page inside the router and an authenticated AuthProvider.
 * Wrapped in ToastProvider — App.tsx does this for every real page (ErrorBoundary -> ToastProvider ->
 * Router), so any component that calls useToast() works the same way here as it does in production. */
export const renderPage = (
  ui: ReactElement,
  {
    route = '/',
    path = '/',
    extraRoutes,
    user = adminUser,
    state,
  }: { route?: string; path?: string; extraRoutes?: ReactNode; user?: typeof adminUser; state?: unknown } = {}
) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify(user));
  const router = memoryRouter(
    <>
      <Route path={path} element={ui} />
      {extraRoutes}
    </>,
    entryFor(route, state)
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
  localStorage.clear();
  const router = memoryRouter(<Route path="*" element={ui} />, route);
  return render(
    <AuthProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  );
};
