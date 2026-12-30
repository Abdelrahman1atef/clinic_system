import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from '../../pages/Login';
import ResetPassword from '../../pages/ResetPassword';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui/Toast';
import { switchLanguage } from '../setup';

vi.mock('../../api/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/auth')>();
  return { ...original, login: vi.fn(), resetPassword: vi.fn() };
});
vi.mock('../../api/public', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/public')>();
  return { ...original, tenantHost: vi.fn() };
});

const renderAt = (entry: string | { pathname: string; state: unknown }) =>
  render(
    <AuthProvider bootstrap={null}>
      <ToastProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/dashboard" element={<p>Dashboard page</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </AuthProvider>
  );

/** Owner 2026-10-24 (MVP v1.39 §6 rule 34): a first-time password from the console — choose your own before anything else. */
describe('signing in with a first-time password', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.resetPassword).mockReset();
    vi.mocked(publicApi.tenantHost).mockReset().mockResolvedValue(null as never);
  });

  it('goes straight to Choose your own password, which sends the token (never in the address) and opens the session', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.login).mockResolvedValue({ password_change: { token: 'first-tok', expires_in: 3600 } });
    vi.mocked(authApi.resetPassword).mockResolvedValue({
      user: { id: 'u1', email: 'sami@alshifa.test', first_name: 'Sami', last_name: 'Nasser', organization_id: 'o', branch_id: 'b', roles: ['owner'], permissions: [] },
      support: null,
    } as never);
    renderAt('/login');

    // 064: the sign-in field takes the sign-in name (an address still works for a person who has one).
    await user.type(screen.getByLabelText(/^Username/), 'sami@alshifa.test');
    await user.type(screen.getByLabelText(/^Password/), 'Clinic-Start-2026');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
    expect(screen.getByText(/You signed in with a first-time password/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^New password/), 'Sami-Own-Pass9');
    await user.type(screen.getByLabelText(/Confirm new password/), 'Sami-Own-Pass9');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    await waitFor(() => expect(authApi.resetPassword).toHaveBeenCalledWith('first-tok', 'Sami-Own-Pass9'));
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  });

  it('an e-mailed link keeps its usual title (no first-time notice)', () => {
    renderAt('/reset-password?token=abc');
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    expect(screen.queryByText(/first-time password/)).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderAt({ pathname: '/reset-password', state: { first: true, token: 'first-tok' } });
    expect(screen.getByRole('heading', { name: 'اختر كلمة مرور خاصة بك' })).toBeInTheDocument();
  });
});
