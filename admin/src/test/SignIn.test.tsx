import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import SignIn from '../pages/SignIn';
import * as authApi from '../api/auth';
import { ApiError } from '../api/client';

vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, login: vi.fn(), factorVerify: vi.fn() };
});

const login = vi.mocked(authApi.login);
const factorVerify = vi.mocked(authApi.factorVerify);

const view = () =>
  renderPage(<SignIn />, {
    admin: null,
    route: '/sign-in',
    path: '/sign-in',
    extraRoutes: <Route path="/factor-setup" element={<p>factor setup screen</p>} />,
  });

const fillPassword = async () => {
  await userEvent.type(screen.getByLabelText(new RegExp(t('signin.email'))), 'olivia@platform.test');
  await userEvent.type(screen.getByLabelText(new RegExp(t('signin.password'))), 'Operator-Pass1');
  await userEvent.click(screen.getByRole('button', { name: t('signin.continue') }));
};

describe('<SignIn>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for the authenticator code after the password, then signs in', async () => {
    login.mockResolvedValue({ challenge: 'code', challenge_token: 'challenge-1' });
    factorVerify.mockResolvedValue({ access_token: 't', expires_in: 600, admin: owner, recovery_codes_left: 10 });
    view();
    await fillPassword();

    expect(await screen.findByRole('heading', { name: t('signin.code_title') })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.code'))), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('signin.verify') }));
    await waitFor(() => expect(factorVerify).toHaveBeenCalledWith('challenge-1', { code: '123456' }));
  });

  it('switches to a recovery code and sends it as one', async () => {
    login.mockResolvedValue({ challenge: 'code', challenge_token: 'challenge-2' });
    factorVerify.mockResolvedValue({ access_token: 't', expires_in: 600, admin: owner, recovery_codes_left: 9 });
    view();
    await fillPassword();
    await userEvent.click(await screen.findByRole('button', { name: t('signin.use_recovery') }));
    await userEvent.type(screen.getByLabelText(new RegExp(t('signin.recovery_code'))), 'ABCDE-FGHJK');
    await userEvent.click(screen.getByRole('button', { name: t('signin.verify') }));
    await waitFor(() => expect(factorVerify).toHaveBeenCalledWith('challenge-2', { recovery_code: 'ABCDE-FGHJK' }));
  });

  it('sends an administrator who has no authenticator yet to the set-up screen', async () => {
    login.mockResolvedValue({ challenge: 'factor_setup', challenge_token: 'challenge-3' });
    view();
    await fillPassword();
    expect(await screen.findByText('factor setup screen')).toBeInTheDocument();
  });

  it('shows the server message on a wrong password and keeps the form', async () => {
    login.mockRejectedValue(new ApiError(401, 'Invalid email or password'));
    view();
    await fillPassword();
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('signin.continue') })).toBeInTheDocument();
  });

  it('shows the code error without leaving the code step', async () => {
    login.mockResolvedValue({ challenge: 'code', challenge_token: 'challenge-4' });
    factorVerify.mockRejectedValue(new ApiError(401, 'The code is not valid.'));
    view();
    await fillPassword();
    await userEvent.type(await screen.findByLabelText(new RegExp(t('signin.code'))), '000000');
    await userEvent.click(screen.getByRole('button', { name: t('signin.verify') }));
    expect(await screen.findByText('The code is not valid.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('signin.code_title') })).toBeInTheDocument();
  });

  it('renders in Arabic, right to left, with the language toggle', async () => {
    await switchLanguage('ar');
    view();
    expect(screen.getByRole('heading', { name: t('signin.title') })).toHaveTextContent('تسجيل دخول المشغّل');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('button', { name: t('common.language') })).toBeInTheDocument();
  });
});

describe('<SignIn> password visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts hidden and reveals the password with its own control', async () => {
    view();
    const password = screen.getByLabelText(new RegExp(t('signin.password'))) as HTMLInputElement;
    expect(password.type).toBe('password');
    await userEvent.type(password, 'Operator-Pass1');
    await userEvent.click(screen.getByRole('button', { name: t('ui.input.show_password') }));
    expect(password.type).toBe('text');
    expect(password.value).toBe('Operator-Pass1');
    await userEvent.click(screen.getByRole('button', { name: t('ui.input.hide_password') }));
    expect(password.type).toBe('password');
  });
});
