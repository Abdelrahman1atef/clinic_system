import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import Login from '../../pages/Login';
import ForgotPassword from '../../pages/ForgotPassword';
import { ProtectedRoute } from '../../App';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../../components/ui';
import { SESSION_EXPIRED_EVENT, noteExpiryReason } from '../../api/client';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { makeApiError, adminUser } from '../mocks/api';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/auth');
vi.mock('../../api/public', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/public')>()), tenantHost: vi.fn(async () => ({ main: true })) }));

describe('<Login>', () => {
  beforeEach(() => {
    vi.mocked(authApi.login).mockReset();
    // 079 (#531): the installation's answer is what decides which *forgot password* a person gets, so a case that sets it must not leave it set for the
    // next one - `carries the typed email` follows the free-trial cases, which answer `local` and `hosted` on purpose.
    vi.mocked(authApi.installation).mockReset();
    vi.mocked(publicApi.tenantHost).mockReset().mockResolvedValue({ main: true });
  });

  it('leaves *keep me signed in* unticked, and sends the preference only when it is ticked', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/^Username/), 'admin@clinic.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    const box = screen.getByRole('checkbox', { name: t('login.remember_me') });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(box).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(authApi.login).toHaveBeenCalledWith('admin@clinic.com', 'Password123', true));
  });

  it('submits credentials and opens the session on success (026: no token in page storage)', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/^Username/), 'admin@clinic.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(authApi.login).toHaveBeenCalledWith('admin@clinic.com', 'Password123', false));
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('shows the typed password on request and hides it again', async () => {
    renderAnonymous(<Login />, '/login');
    const field = screen.getByLabelText(/^Password/);
    await userEvent.type(field, 'Password123');
    expect(field).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field).toHaveAttribute('type', 'text');
    expect(field).toHaveValue('Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(field).toHaveAttribute('type', 'password');
  });

  // 079 (#358): the trial offer is a hosted clinic's, and a clinic's own machine says so.
  it('offers a free trial where the installation has one', async () => {
    vi.mocked(authApi.installation).mockResolvedValue({ profile: 'hosted', trial: true, signup: true });
    renderAnonymous(<Login />, '/login');
    expect(await screen.findByRole('link', { name: 'Start a free trial' })).toHaveAttribute('href', '/signup');
  });

  it('does not offer a free trial on a clinic\'s own machine', async () => {
    vi.mocked(authApi.installation).mockResolvedValue({ profile: 'local', trial: false, signup: false });
    renderAnonymous(<Login />, '/login');
    await waitFor(() => expect(authApi.installation).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Start a free trial' })).toBeNull();
  });

  it('links to the forgot-password page', () => {
    renderAnonymous(<Login />, '/login');
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password');
  });

  it('shows the server message in the banner and field errors inline (Arabic)', async () => {
    await switchLanguage('ar');
    vi.mocked(authApi.login).mockRejectedValue(
      makeApiError(400, 'فشل التحقق من البيانات', { identifier: 'يجب إدخال اسم المستخدم' })
    );
    renderAnonymous(<Login />, '/login');
    expect(screen.getByRole('heading', { name: 'تسجيل الدخول إلى عيادتك' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toEqual(expect.arrayContaining(['فشل التحقق من البيانات', 'يجب إدخال اسم المستخدم']));
  });

  it('shows invalid credentials as a banner only', async () => {
    vi.mocked(authApi.login).mockRejectedValue(makeApiError(401, 'Invalid email or password'));
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/^Username/), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/^Password/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('redirects when already authenticated', async () => {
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

/** 014 US4 — S005-1, S005-2, S005-3a (research R6/R7). */
describe('<Login> — context carried (014)', () => {
  beforeEach(() => {
    vi.mocked(authApi.login).mockReset();
    sessionStorage.clear();
  });

  it('lets the browser fill the sign-in fields', () => {
    renderAnonymous(<Login />, '/login');
    expect(screen.getByLabelText(/^Username/)).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('autocomplete', 'current-password');
  });

  it('carries the typed email to Forgot password', async () => {
    renderAnonymous(
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Routes>,
      '/login'
    );
    await userEvent.type(screen.getByLabelText(/^Username/), 'sara@clinic.com');
    await userEvent.click(screen.getByRole('link', { name: /Forgot your password/ }));
    expect(await screen.findByRole('heading', { name: t('auth.forgot_title') })).toBeInTheDocument();
    // 064: the sign-in field is the name, but the reset link still goes to the account's e-mail — the page asks for that.
    expect(screen.getByLabelText(/^Email/)).toHaveValue('sara@clinic.com');
  });

  it('returns to the page where the session expired, with the email already filled in', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ user: adminUser, support: null });
    const { renderPage } = await import('../render');
    renderPage(<ProtectedRoute><p>Profile page</p></ProtectedRoute>, {
      route: '/patients/p1',
      path: '/patients/:id',
      extraRoutes: <><Route path="/login" element={<Login />} /><Route path="/dashboard" element={<p>dash</p>} /></>,
    });
    expect(await screen.findByText('Profile page')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    const emailBox = await screen.findByLabelText(/^Username/);
    expect(emailBox).toHaveValue(adminUser.email);
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Profile page')).toBeInTheDocument();
    expect(sessionStorage.getItem('auth.lastEmail')).toBeNull();
  });

  // Finish plan B3 (B2 polish): after an idle or 12-hour sign-out the page says which one.
  it.each([
      ['session_idle', 'You were signed out after an hour without activity.'],
      ['session_expired', 'You were signed out after 12 hours'],
      ['organization_deleted', 'This clinic account has been deleted'],
    ])(
    'names the reason after a %s sign-out',
    async (code, text) => {
      renderAnonymous(<Login />, '/login');
      noteExpiryReason({ response: { data: { error: { code } } } });
      act(() => {
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      });
      expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    }
  );

  it('forgets the email on an explicit sign-out', async () => {
    sessionStorage.setItem('auth.lastEmail', adminUser.email);
    const SignOut = () => {
      const { logout } = useAuth();
      return <Button onClick={() => void logout()}>out</Button>;
    };
    const { renderPage } = await import('../render');
    renderPage(<SignOut />);
    await userEvent.click(screen.getByRole('button', { name: 'out' }));
    await waitFor(() => expect(sessionStorage.getItem('auth.lastEmail')).toBeNull());
    cleanup();
    renderAnonymous(<Login />, '/login');
    expect(screen.getByLabelText(/^Username/)).toHaveValue('');
  });
});
