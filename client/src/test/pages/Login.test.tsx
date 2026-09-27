import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Login from '../../pages/Login';
import * as authApi from '../../api/auth';
import { renderAnonymous } from '../render';
import { makeApiError, adminUser } from '../mocks/api';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/auth');

describe('<Login>', () => {
  beforeEach(() => {
    vi.mocked(authApi.login).mockReset();
  });

  it('submits credentials and stores the session on success', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ token: 'tok', refresh_token: 'ref', expires_in: 900, user: adminUser });
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/Email address/), 'admin@clinic.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(authApi.login).toHaveBeenCalledWith('admin@clinic.com', 'Password123'));
    await waitFor(() => expect(localStorage.getItem('token')).toBe('tok'));
    expect(localStorage.getItem('refresh_token')).toBe('ref');
  });

  it('links to the forgot-password page', () => {
    renderAnonymous(<Login />, '/login');
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password');
  });

  it('shows the server message in the banner and field errors inline (Arabic)', async () => {
    await switchLanguage('ar');
    vi.mocked(authApi.login).mockRejectedValue(
      makeApiError(400, 'فشل التحقق من البيانات', { email: 'يجب إدخال البريد الإلكتروني' })
    );
    renderAnonymous(<Login />, '/login');
    expect(screen.getByRole('heading', { name: 'تسجيل الدخول إلى عيادتك' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toEqual(expect.arrayContaining(['فشل التحقق من البيانات', 'يجب إدخال البريد الإلكتروني']));
  });

  it('shows invalid credentials as a banner only', async () => {
    vi.mocked(authApi.login).mockRejectedValue(makeApiError(401, 'Invalid email or password'));
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/Email address/), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/^Password/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('redirects when already authenticated', async () => {
    localStorage.setItem('token', 't');
    localStorage.setItem('user', JSON.stringify(adminUser));
    const { renderPage } = await import('../render');
    renderPage(<Login />, { route: '/login', path: '/login', extraRoutes: <Route path="/dashboard" element={<p>dash</p>} /> });
    expect(await screen.findByText('dash')).toBeInTheDocument();
  });

  it('switches the sign-in screen to Arabic from the card (013 B002-1)', async () => {
    renderAnonymous(<Login />, '/login');
    await userEvent.click(screen.getByRole('button', { name: 'Language' }));
    try {
      expect(await screen.findByRole('heading', { name: t('login.title') })).toBeInTheDocument();
      expect(t('login.title')).not.toBe('Sign in');
      await waitFor(() => expect(document.documentElement.dir).toBe('rtl'));
      expect(screen.getByRole('button', { name: 'اللغة' })).toHaveTextContent('English');
    } finally {
      await switchLanguage('en');
    }
  });
});
