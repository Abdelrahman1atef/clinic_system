import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Login from '../../pages/Login';
import * as authApi from '../../api/auth';
import { renderAnonymous } from '../render';
import { makeApiError, adminUser } from '../mocks/api';
import { t } from '../setup';

vi.mock('../../api/auth');

/** 028 (MVP v1.23 §6 rule 22): the second step of the sign-in page. */
describe('<Login> second step', () => {
  beforeEach(() => {
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.verifyFactor).mockReset();
  });

  const signInWithPassword = async () => {
    await userEvent.type(screen.getByLabelText(/Email address/), 'doc@clinic.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  it('asks for the authenticator code after the password and opens the session with it', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'tok-1', expires_in: 300 });
    vi.mocked(authApi.verifyFactor).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<Login />, '/login');
    await signInWithPassword();

    expect(await screen.findByRole('heading', { name: t('mfa.code_title') })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Password/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.verify') }));
    await waitFor(() => expect(authApi.verifyFactor).toHaveBeenCalledWith('tok-1', { code: '123456' }));
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('switches to a recovery code and sends it as such', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'tok-2', expires_in: 300 });
    vi.mocked(authApi.verifyFactor).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<Login />, '/login');
    await signInWithPassword();

    await userEvent.click(await screen.findByRole('button', { name: t('mfa.use_recovery') }));
    expect(screen.getByText(t('mfa.recovery_hint'))).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.recovery_code'))), 'ABCD-EFGH-JKLM-NPQR');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.verify') }));
    await waitFor(() => expect(authApi.verifyFactor).toHaveBeenCalledWith('tok-2', { recovery_code: 'ABCD-EFGH-JKLM-NPQR' }));
    // And back to the authenticator code.
    expect(screen.queryByRole('button', { name: t('mfa.use_recovery') })).not.toBeInTheDocument();
  });

  it('shows a wrong code in the banner and keeps the step; the footer link starts again from the password', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'tok-3', expires_in: 300 });
    vi.mocked(authApi.verifyFactor).mockRejectedValue(makeApiError(401, 'The code is not valid'));
    renderAnonymous(<Login />, '/login');
    await signInWithPassword();

    await userEvent.type(await screen.findByLabelText(new RegExp(t('mfa.code'))), '000000');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.verify') }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The code is not valid');
    expect(screen.getByRole('heading', { name: t('mfa.code_title') })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: t('auth.back_to_login') }));
    expect(await screen.findByLabelText(/^Password/)).toBeInTheDocument();
  });
});
