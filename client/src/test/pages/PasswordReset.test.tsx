import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import ForgotPassword from '../../pages/ForgotPassword';
import ResetPassword from '../../pages/ResetPassword';
import Login from '../../pages/Login';
import * as authApi from '../../api/auth';
import { renderAnonymous } from '../render';
import { makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/auth');
vi.mock('../../api/public', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/public')>()),
  tenantHost: vi.fn(async () => ({ main: true })),
}));

describe('<ForgotPassword>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.forgotPassword).mockReset();
  });

  it('submits the email and shows the neutral confirmation', async () => {
    vi.mocked(authApi.forgotPassword).mockResolvedValue();
    renderAnonymous(<ForgotPassword />, '/forgot-password');
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Email address/), 'someone@clinic.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(authApi.forgotPassword).toHaveBeenCalledWith('someone@clinic.com'));
    expect(await screen.findByText(/reset link is on its way/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('shows a field error for an invalid email', async () => {
    vi.mocked(authApi.forgotPassword).mockRejectedValue(makeApiError(400, 'Validation failed', { email: 'Email must be a valid email address' }));
    renderAnonymous(<ForgotPassword />, '/forgot-password');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Email must be a valid email address')).toBeInTheDocument();
  });
});

describe('<ResetPassword>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.resetPassword).mockReset();
  });

  it('requires matching passwords, then submits the token and routes to login with a notice', async () => {
    vi.mocked(authApi.resetPassword).mockResolvedValue(null);
    localStorage.clear();
    const { container } = renderAnonymous(<ResetPassword />, '/reset-password?token=abc123');
    expect(container).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/^New password/), 'Strong123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Strong124');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('The two passwords do not match')).toBeInTheDocument();
    expect(authApi.resetPassword).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText(/Confirm new password/));
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Strong123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    await waitFor(() => expect(authApi.resetPassword).toHaveBeenCalledWith('abc123', 'Strong123'));
  });

  it('explains an invalid link when the token is missing and shows server errors', async () => {
    renderAnonymous(<ResetPassword />, '/reset-password');
    expect(screen.getByRole('alert')).toHaveTextContent(/This reset link is invalid/);
    localStorage.clear();

    vi.mocked(authApi.resetPassword).mockRejectedValue(makeApiError(400, 'The password reset link is invalid or has expired'));
    renderAnonymous(<ResetPassword />, '/reset-password?token=expired');
    await userEvent.type(screen.getAllByLabelText(/^New password/)[0], 'Strong123');
    await userEvent.type(screen.getAllByLabelText(/Confirm new password/)[0], 'Strong123');
    await userEvent.click(screen.getAllByRole('button', { name: 'Set new password' })[0]);
    expect(await screen.findByText('The password reset link is invalid or has expired')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderAnonymous(<ResetPassword />, '/reset-password?token=abc');
    expect(screen.getByRole('heading', { name: 'اختر كلمة مرور جديدة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تعيين كلمة المرور الجديدة' })).toBeInTheDocument();
  });
});

describe('<ResetPassword> opens a session (015 S005-3b)', () => {
  const session = {
    user: { id: 'u1', email: 'a@b.c', first_name: 'A', last_name: 'B', organization_id: 'o', branch_id: 'b', roles: ['receptionist'], permissions: [] },
    support: null,
  };
  beforeEach(async () => {
    await switchLanguage('en');
    localStorage.clear();
    vi.mocked(authApi.resetPassword).mockReset();
  });

  const submit = async () => {
    await userEvent.type(screen.getByLabelText(/^New password/), 'Strong123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Strong123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
  };

  it('signs in and goes to the dashboard with a toast', async () => {
    vi.mocked(authApi.resetPassword).mockResolvedValue(session);
    const { render } = await import('@testing-library/react');
    const { MemoryRouter, Routes } = await import('react-router-dom');
    const { AuthProvider } = await import('../../context/AuthContext');
    const { ToastProvider } = await import('../../components/ui/Toast');
    render(
      <AuthProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/reset-password?token=abc']}>
            <Routes>
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/dashboard" element={<p>Dashboard page</p>} />
              <Route path="/login" element={<p>Login page</p>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthProvider>
    );
    await submit();
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(await screen.findByText(/signed in/)).toBeInTheDocument();
    // 026 (D2): no session token ever reaches page storage.
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('falls back to the sign-in notice when no session comes back', async () => {
    vi.mocked(authApi.resetPassword).mockResolvedValue(null);
    const { render } = await import('@testing-library/react');
    const { MemoryRouter, Routes } = await import('react-router-dom');
    const { AuthProvider } = await import('../../context/AuthContext');
    const { ToastProvider } = await import('../../components/ui/Toast');
    render(
      <AuthProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/reset-password?token=abc']}>
            <Routes>
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/login" element={<Login />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthProvider>
    );
    await submit();
    expect(await screen.findByText(/Your password was reset/)).toBeInTheDocument();
  });
});

describe('<Login> after a reset', () => {
  it('shows the notice passed through navigation state', async () => {
    await switchLanguage('en');
    localStorage.clear();
    vi.mocked(authApi.resetPassword).mockResolvedValue(null);
    const { render } = await import('@testing-library/react');
    const { MemoryRouter, Routes } = await import('react-router-dom');
    const { AuthProvider } = await import('../../context/AuthContext');
    const { ToastProvider } = await import('../../components/ui/Toast');
    render(
      <AuthProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/reset-password?token=abc']}>
            <Routes>
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/login" element={<Login />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthProvider>
    );
    await userEvent.type(screen.getByLabelText(/^New password/), 'Strong123');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Strong123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText(/Your password was reset/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('language toggle on the password screens (013 B002-1)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('is on the forgot-password page', () => {
    renderAnonymous(<ForgotPassword />, '/forgot-password');
    expect(screen.getByRole('button', { name: 'Language' })).toHaveTextContent('العربية');
  });

  it('is on the reset-password page and switches it to Arabic', async () => {
    renderAnonymous(<ResetPassword />, '/reset-password?token=abc');
    await userEvent.click(screen.getByRole('button', { name: 'Language' }));
    try {
      expect(await screen.findByRole('heading', { name: 'اختر كلمة مرور جديدة' })).toBeInTheDocument();
    } finally {
      await switchLanguage('en');
    }
  });
});

/** 014 US4 — S005-3a, S005-4 (research R7). */
describe('password screens — context carried (014)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.resetPassword).mockReset();
  });

  it('marks the new-password fields for the password manager', () => {
    renderAnonymous(<ResetPassword />, '/reset-password?token=abc');
    expect(screen.getByLabelText(/^New password/)).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText(/^Confirm/)).toHaveAttribute('autocomplete', 'new-password');
  });

  it('offers a new link when the link has no token', () => {
    renderAnonymous(<ResetPassword />, '/reset-password');
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('offers a new link when the server refuses the token', async () => {
    vi.mocked(authApi.resetPassword).mockRejectedValue(makeApiError(400, 'The password reset link is invalid or has expired'));
    renderAnonymous(<ResetPassword />, '/reset-password?token=old');
    await userEvent.type(screen.getByLabelText(/^New password/), 'Strong123');
    await userEvent.type(screen.getByLabelText(/^Confirm/), 'Strong123');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText(/invalid or has expired/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toBeInTheDocument();
  });
});

describe('<ResetPassword> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.resetPassword).mockReset();
  });

  it('starts hidden and reveals each field with its own control, keeping what was typed', async () => {
    renderAnonymous(<ResetPassword />, '/reset-password?token=abc123');
    const password = screen.getByLabelText(/^New password/) as HTMLInputElement;
    const confirm = screen.getByLabelText(/^Confirm/) as HTMLInputElement;
    expect(password.type).toBe('password');
    expect(confirm.type).toBe('password');

    await userEvent.type(password, 'Strong123');
    await userEvent.click(screen.getAllByRole('button', { name: 'Show password' })[0]);
    expect(password.type).toBe('text');
    expect(password.value).toBe('Strong123');
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();
    // the confirmation keeps its own state: revealing one does not reveal the other
    expect(confirm.type).toBe('password');

    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password.type).toBe('password');
    expect(password.value).toBe('Strong123');
  });
});
