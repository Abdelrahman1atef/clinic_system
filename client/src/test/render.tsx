import type { ReactElement, ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { adminUser } from './mocks/api';
import type { SupportContact } from '../api/auth';

/**
 * #1020: a click that navigates needs one explicit `act` flush before the new route is asserted on.
 *
 * React Router commits a location change inside `React.startTransition` (react-router 7.18, the data router's
 * `React.startTransition(() => setStateImpl(newState))`). When that commit lands in an `act()` scope that has
 * already flushed, the update is queued and never flushed again - `waitFor`/`findBy*` only flush the act queue
 * for their own ticks, so polling can wait for ever while the old route stays on screen. Measured on
 * `PatientForm.people.test.tsx`: roughly one run in ten ended with the register form still mounted and
 * "profile page" never rendered, and a 20 s `waitFor` never recovered it, while one empty `act` after the
 * click did. Each attempt is a flush, and the attempt count is a bound on how many flushes are allowed - not a
 * longer timeout: the wait still fails when the route genuinely never arrives.
 */
export const flushRouteCommit = async (committed: () => boolean, attempts = 20): Promise<void> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- one flush at a time: the commit has to be able to land between them
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (committed()) return;
  }
};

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
