import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Route, Routes } from 'react-router-dom';
import SupportSession from '../../pages/SupportSession';
import { ProtectedRoute } from '../../App';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui/Toast';
import * as authApi from '../../api/auth';
import { SUPPORT_SESSION_ENDED_EVENT } from '../../api/client';
import { makeApiError, adminUser } from '../mocks/api';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/auth');

const sessionUser = { ...adminUser, support_session: { id: 's1', mode: 'read_only' as const, operator_name: 'Sam Support', ends_at: '2099-01-01T00:00:00.000Z' } };

const renderEntry = (bootstrap: authApi.LoginResult | null = null) => {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <Routes>
            <Route path="/support-session" element={<SupportSession />} />
            <Route path="/login" element={<p>login page</p>} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <p>dashboard page</p>
                </ProtectedRoute>
              }
            />
          </Routes>
        ),
      },
    ],
    { initialEntries: ['/support-session'] }
  );
  return render(
    <AuthProvider bootstrap={bootstrap}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  );
};

/**
 * 028 T080 (MVP v1.23 section 25 P47, P51): the support-session entry trades the one-time code from the address fragment,
 * erases it from the address, opens the acted-as user's app in this tab, and is the "session ended" screen afterwards.
 */
describe('<SupportSession>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.exchangeSupportCode).mockReset();
    window.history.replaceState(null, '', '/support-session');
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('trades the code once, erases it from the address, and opens the dashboard as the acted-as user', async () => {
    window.history.replaceState(null, '', '/support-session#code=abcdefghijklmnopqrstuvwxyz');
    vi.mocked(authApi.exchangeSupportCode).mockResolvedValue({ user: sessionUser, support: null });
    renderEntry();
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(authApi.exchangeSupportCode).toHaveBeenCalledTimes(1);
    expect(authApi.exchangeSupportCode).toHaveBeenCalledWith('abcdefghijklmnopqrstuvwxyz');
    expect(window.location.hash).toBe('');
  });

  it('explains a link without a code and never calls the API', async () => {
    renderEntry();
    expect(await screen.findByText(t('support_session.no_code'))).toBeInTheDocument();
    expect(authApi.exchangeSupportCode).not.toHaveBeenCalled();
  });

  it('explains a code that no longer works (used, expired or from another address)', async () => {
    window.history.replaceState(null, '', '/support-session#code=abcdefghijklmnopqrstuvwxyz');
    vi.mocked(authApi.exchangeSupportCode).mockRejectedValue(makeApiError(404, 'The requested route does not exist'));
    renderEntry();
    expect(await screen.findByText(t('support_session.invalid_code'))).toBeInTheDocument();
  });

  it('says so when the address was tried too often', async () => {
    window.history.replaceState(null, '', '/support-session#code=abcdefghijklmnopqrstuvwxyz');
    vi.mocked(authApi.exchangeSupportCode).mockRejectedValue(makeApiError(429, 'Too many attempts'));
    renderEntry();
    expect(await screen.findByText(t('support_session.too_many'))).toBeInTheDocument();
  });

  it('lands a tab whose session ended on the "session ended" screen, not the sign-in page', async () => {
    renderEntry({ user: sessionUser, support: null });
    expect(screen.queryByText('login page')).not.toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event(SUPPORT_SESSION_ENDED_EVENT)));
    await waitFor(() => expect(screen.getByText(t('support_session.ended_title'))).toBeInTheDocument());
    expect(screen.getByText(t('support_session.ended_body'))).toBeInTheDocument();
    expect(screen.queryByText('login page')).not.toBeInTheDocument();
  });
});
