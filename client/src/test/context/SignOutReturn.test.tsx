import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from '../../context/AuthContext';
import { returnPath } from '../../context/sessionReturn';
import { SESSION_EXPIRED_EVENT } from '../../api/client';
import { ProtectedRoute } from '../../App';
import * as authApi from '../../api/auth';
import { adminUser } from '../mocks/api';

vi.mock('../../api/auth');

/**
 * Live walk 2026-10-20: the Admin signed out on Branch settings and the doctor who signed in next was sent to Branch
 * settings — the "back to the page you were on" of a session expiry (014 R6) also applied after an explicit sign-out,
 * i.e. to the next person at the computer. It now applies only when the session ended on its own.
 */
describe('the page to return to after signing in', () => {
  beforeEach(() => {
    vi.mocked(authApi.logout).mockReset().mockResolvedValue();
  });

  const Settings = () => {
    const { logout } = useAuth();
    const navigate = useNavigate();
    return (
      <button
        type="button"
        onClick={async () => {
          await logout();
          navigate('/login');
        }}
      >
        Sign out
      </button>
    );
  };
  const LoginProbe = () => <p>return to: {returnPath(useLocation().state) ?? 'none'}</p>;

  const renderAt = () =>
    render(
      <AuthProvider bootstrap={{ user: adminUser, support: null }}>
        <MemoryRouter initialEntries={['/admin/branch']}>
          <Routes>
            <Route path="/login" element={<LoginProbe />} />
            <Route path="/admin/branch" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

  it('forgets the page after an explicit sign-out (the next person starts on their dashboard)', async () => {
    renderAt();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('return to: none')).toBeInTheDocument();
  });

  it('keeps the page when the session expired on its own', async () => {
    renderAt();
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(await screen.findByText('return to: /admin/branch')).toBeInTheDocument();
  });
});
