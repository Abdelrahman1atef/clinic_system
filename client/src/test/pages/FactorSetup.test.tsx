import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, Route, Routes } from 'react-router-dom';
import FactorSetup from '../../pages/FactorSetup';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui/Toast';
import * as authApi from '../../api/auth';
import * as mfaApi from '../../api/mfa';
import { adminUser } from '../mocks/api';
import { t } from '../setup';

vi.mock('../../api/auth');
vi.mock('../../api/mfa', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/mfa')>()), startSetupFromChallenge: vi.fn() }));

const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EFGH-JKLM-NP${String(i).padStart(2, '0')}`);

const renderSetup = (state?: unknown) => {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <Routes>
            <Route path="/factor-setup" element={<FactorSetup />} />
            <Route path="/login" element={<p>login page</p>} />
            <Route path="/dashboard" element={<p>dashboard page</p>} />
          </Routes>
        ),
      },
    ],
    { initialEntries: [{ pathname: '/factor-setup', state }] }
  );
  return render(
    <AuthProvider bootstrap={null}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  );
};

/** 028 (MVP v1.23 §6 rule 22, FR-032): Owners and Admins set the factor up before their first sign-in completes. */
describe('<FactorSetup>', () => {
  beforeEach(() => {
    vi.mocked(mfaApi.startSetupFromChallenge).mockReset();
    vi.mocked(authApi.confirmFactorSetup).mockReset();
  });

  it('goes back to the sign-in without a challenge', async () => {
    renderSetup(undefined);
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(mfaApi.startSetupFromChallenge).not.toHaveBeenCalled();
  });

  it('shows the key, confirms with the first code, then the recovery codes once before the session opens', async () => {
    vi.mocked(mfaApi.startSetupFromChallenge).mockResolvedValue({ secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/Clinic:doc@clinic.com?secret=JBSWY3DPEHPK3PXP' });
    vi.mocked(authApi.confirmFactorSetup).mockResolvedValue({ result: { user: adminUser, support: null }, recovery_codes: CODES });
    renderSetup({ challenge_token: 'setup-tok' });

    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(mfaApi.startSetupFromChallenge).toHaveBeenCalledWith('setup-tok');
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '654321');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.confirm') }));
    await waitFor(() => expect(authApi.confirmFactorSetup).toHaveBeenCalledWith('setup-tok', '654321'));

    // The ten codes are shown; Continue stays off until the user says they saved them.
    expect(await screen.findAllByRole('listitem')).toHaveLength(10);
    const next = screen.getByRole('button', { name: t('mfa.continue') });
    expect(next).toBeDisabled();
    expect(screen.queryByText('dashboard page')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(t('mfa.recovery_saved')));
    await userEvent.click(next);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
  });

  // Owner request 2026-10-24: the development build offers *Skip for now*; a production build has no such button or request.
  it('offers Skip for now in development, which opens the session without a factor', async () => {
    vi.mocked(mfaApi.startSetupFromChallenge).mockResolvedValue({ secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' });
    vi.mocked(authApi.skipFactorSetupDev).mockResolvedValue({ user: adminUser, support: null });
    renderSetup({ challenge_token: 'setup-tok' });
    await userEvent.click(await screen.findByRole('button', { name: t('mfa.dev_skip') }));
    await waitFor(() => expect(authApi.skipFactorSetupDev).toHaveBeenCalledWith('setup-tok'));
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(authApi.confirmFactorSetup).not.toHaveBeenCalled();
  });
});
