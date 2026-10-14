import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage, owner } from './render';
import { t } from './setup';
import FactorSetup from '../pages/FactorSetup';
import * as authApi from '../api/auth';
import { ApiError } from '../api/client';

vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, factorSetup: vi.fn(), factorConfirm: vi.fn() };
});

const factorSetup = vi.mocked(authApi.factorSetup);
const factorConfirm = vi.mocked(authApi.factorConfirm);

const CODES = Array.from({ length: 10 }, (_, i) => `AAAA${i}-BBBB${i}`);

const view = () =>
  renderPage(<FactorSetup />, {
    admin: null,
    route: { pathname: '/factor-setup', state: { challenge_token: 'challenge-1' } },
    path: '/factor-setup',
    extraRoutes: (
      <>
        <Route path="/" element={<p>console home</p>} />
        <Route path="/sign-in" element={<p>sign in screen</p>} />
      </>
    ),
  });

describe('<FactorSetup>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    factorSetup.mockResolvedValue({ otpauth_uri: 'otpauth://totp/Clinic%20Platform:olivia%40platform.test?secret=JBSWY3DPEHPK3PXP', secret: 'JBSWY3DPEHPK3PXP' });
  });

  it('shows the QR code and the key, confirms with the first code and then shows ten recovery codes', async () => {
    factorConfirm.mockResolvedValue({ access_token: 't', expires_in: 600, admin: owner, recovery_codes: CODES });
    view();
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: t('factor.qr_label') })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.code'))), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('factor.confirm') }));
    await waitFor(() => expect(factorConfirm).toHaveBeenCalledWith('challenge-1', '123456'));

    expect(await screen.findByRole('heading', { name: t('recovery.title') })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText(CODES[0])).toBeInTheDocument();

    // Continue is only possible after "I saved these codes".
    const cont = screen.getByRole('button', { name: t('recovery.continue') });
    expect(cont).toBeDisabled();
    await userEvent.click(screen.getByLabelText(t('recovery.saved')));
    expect(cont).toBeEnabled();
    await userEvent.click(cont);
    expect(await screen.findByText('console home')).toBeInTheDocument();
  });

  it('shows the error for a wrong code and stays on the screen', async () => {
    factorConfirm.mockRejectedValue(new ApiError(401, 'The code is not valid.'));
    view();
    await screen.findByText('JBSWY3DPEHPK3PXP');
    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.code'))), '000000');
    await userEvent.click(screen.getByRole('button', { name: t('factor.confirm') }));
    expect(await screen.findByText('The code is not valid.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('recovery.title') })).not.toBeInTheDocument();
  });

  it('goes back to sign-in when there is no challenge', () => {
    renderPage(<FactorSetup />, {
      admin: null,
      route: '/factor-setup',
      path: '/factor-setup',
      extraRoutes: <Route path="/sign-in" element={<p>sign in screen</p>} />,
    });
    expect(screen.getByText('sign in screen')).toBeInTheDocument();
    expect(factorSetup).not.toHaveBeenCalled();
  });
});
