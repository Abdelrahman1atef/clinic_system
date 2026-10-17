import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import SignIn from '../pages/SignIn';
import MyAccount from '../pages/MyAccount';
import Settings from '../pages/Settings';
import { useStepUp } from '../components/StepUpDialog';
import * as authApi from '../api/auth';
import * as passkeyApi from '../api/passkeys';
import * as settingsApi from '../api/settings';
import type { Passkey } from '../api/passkeys';

vi.mock('../api/passkeys');
vi.mock('../api/settings');
vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, login: vi.fn(), factorVerify: vi.fn(), stepUp: vi.fn(), regenerateRecoveryCodes: vi.fn() };
});

/** 028 T090 (FR-043-FR-044a, MVP v1.23 section 25 P53-P54): passkeys in the console - the browser's WebAuthn API is mocked. */
const passkey = (over: Partial<Passkey> = {}): Passkey => ({ id: 'pk-1', name: 'Work laptop', created_at: '2026-10-01T09:00:00Z', last_used_at: null, backup_eligible: false, ...over });
const session = { access_token: 't', expires_in: 600, admin: owner, recovery_codes_left: 10 };

beforeEach(async () => {
  await switchLanguage('en');
  vi.clearAllMocks();
  vi.mocked(passkeyApi.isSupported).mockReturnValue(true);
  vi.mocked(passkeyApi.list).mockResolvedValue([]);
});

describe('My account - Passkeys', () => {
  it('lists passkeys with their name, synced mark and last use', async () => {
    vi.mocked(passkeyApi.list).mockResolvedValue([passkey(), passkey({ id: 'pk-2', name: 'Phone', backup_eligible: true, last_used_at: '2026-10-10T10:00:00Z' })]);
    renderPage(<MyAccount />);
    expect(await screen.findByText('Work laptop')).toBeInTheDocument();
    expect(screen.getByText('Phone')).toBeInTheDocument();
    expect(screen.getByText(t('passkeys.synced'))).toBeInTheDocument();
    expect(screen.getByText(/last used: never/)).toBeInTheDocument();
  });

  it('adds a passkey under a name and reloads the list', async () => {
    vi.mocked(passkeyApi.add).mockResolvedValue(passkey({ name: 'Office' }));
    renderPage(<MyAccount />);
    await screen.findByText(t('passkeys.none'));
    await userEvent.click(screen.getByRole('button', { name: t('passkeys.add') }));
    expect(await screen.findByText(t('passkeys.name_required'))).toBeInTheDocument();
    expect(passkeyApi.add).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(new RegExp(t('passkeys.name'))), 'Office');
    await userEvent.click(screen.getByRole('button', { name: t('passkeys.add') }));
    await waitFor(() => expect(passkeyApi.add).toHaveBeenCalledWith('Office'));
    await waitFor(() => expect(passkeyApi.list).toHaveBeenCalledTimes(2));
  });

  it('removes a passkey', async () => {
    vi.mocked(passkeyApi.list).mockResolvedValue([passkey()]);
    vi.mocked(passkeyApi.remove).mockResolvedValue();
    renderPage(<MyAccount />);
    await userEvent.click(await screen.findByRole('button', { name: t('passkeys.remove') }));
    await waitFor(() => expect(passkeyApi.remove).toHaveBeenCalledWith('pk-1'));
  });

  it('says so when the browser cannot create passkeys, and asks for one after a recovery sign-in', async () => {
    vi.mocked(passkeyApi.isSupported).mockReturnValue(false);
    renderPage(<MyAccount />, { route: { pathname: '/account', state: { registerPasskey: true } }, path: '/account' });
    expect(await screen.findByText(t('passkeys.unsupported'))).toBeInTheDocument();
    expect(screen.getByText(t('passkeys.register_now'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('passkeys.add') })).not.toBeInTheDocument();
  });

  it('is available in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<MyAccount />);
    expect(await screen.findByText(t('passkeys.title'))).toBeInTheDocument();
  });
});

describe('Sign-in with a passkey', () => {
  const view = () =>
    renderPage(<SignIn />, {
      admin: null,
      route: '/sign-in',
      path: '/sign-in',
      extraRoutes: <Route path="/account" element={<p>account screen</p>} />,
    });
  const fillPassword = async () => {
    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.email'))), 'olivia@platform.test');
    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.password'))), 'Operator-Pass1');
    await userEvent.click(screen.getByRole('button', { name: t('signin.continue') }));
  };

  it('asks for the passkey first, with the code one click away', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'c-1', factors: ['passkey', 'code'] });
    vi.mocked(passkeyApi.signIn).mockRejectedValue(new Error('cancelled'));
    view();
    await fillPassword();
    expect(await screen.findByRole('heading', { name: t('signin.passkey_title') })).toBeInTheDocument();
    await waitFor(() => expect(passkeyApi.signIn).toHaveBeenCalledWith('c-1'));
    await userEvent.click(screen.getByRole('button', { name: t('signin.use_code_instead') }));
    expect(await screen.findByRole('heading', { name: t('signin.code_title') })).toBeInTheDocument();
  });

  it('goes straight to the code when there is no passkey or the browser cannot use one', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'c-2', factors: ['code'] });
    view();
    await fillPassword();
    expect(await screen.findByRole('heading', { name: t('signin.code_title') })).toBeInTheDocument();
    expect(passkeyApi.signIn).not.toHaveBeenCalled();
  });

  it('lands on My account to register a passkey after a recovery sign-in', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ challenge: 'code', challenge_token: 'c-3', factors: ['passkey', 'code'] });
    vi.mocked(passkeyApi.signIn).mockRejectedValue(new Error('lost the device'));
    vi.mocked(authApi.factorVerify).mockResolvedValue({ ...session, register_passkey: true });
    view();
    await fillPassword();
    await userEvent.click(await screen.findByRole('button', { name: t('signin.use_code_instead') }));
    await userEvent.type(await screen.findByLabelText(new RegExp(t('signin.code'))), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('signin.verify') }));
    expect(await screen.findByText('account screen')).toBeInTheDocument();
  });
});

describe('Step-up with a passkey', () => {
  function Trigger() {
    const { ask } = useStepUp();
    return (
      <button type="button" onClick={() => void ask()}>
        ask
      </button>
    );
  }

  it('offers the passkey beside the code to an administrator who has one, and confirms with it', async () => {
    vi.mocked(passkeyApi.list).mockResolvedValue([passkey()]);
    vi.mocked(passkeyApi.stepUp).mockResolvedValue({ valid_until: '2099-01-01T00:00:00Z' });
    renderPage(<Trigger />);
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    await userEvent.click(await screen.findByRole('button', { name: t('stepup.use_passkey') }));
    await waitFor(() => expect(passkeyApi.stepUp).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows only the code field to an administrator without a passkey', async () => {
    renderPage(<Trigger />);
    await userEvent.click(screen.getByRole('button', { name: 'ask' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(passkeyApi.list).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: t('stepup.use_passkey') })).not.toBeInTheDocument();
  });
});

describe('Settings', () => {
  it('shows passkey required and saves a change', async () => {
    vi.mocked(settingsApi.get).mockResolvedValue({ passkey_required: false });
    vi.mocked(settingsApi.update).mockResolvedValue({ passkey_required: true });
    renderPage(<Settings />);
    const toggle = await screen.findByRole('checkbox', { name: t('settings.passkey_required') });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith({ passkey_required: true }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: t('settings.passkey_required') })).toBeChecked());
  });

  it('is read-only for an administrator who cannot write settings', async () => {
    vi.mocked(settingsApi.get).mockResolvedValue({ passkey_required: true });
    renderPage(<Settings />, { admin: { ...owner, role: 'platform_support' } });
    expect(await screen.findByRole('checkbox', { name: t('settings.passkey_required') })).toBeDisabled();
  });
});
