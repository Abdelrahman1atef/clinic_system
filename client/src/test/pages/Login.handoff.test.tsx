import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Login from '../../pages/Login';
import AuthHandoff from '../../pages/AuthHandoff';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { adminUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/auth')>();
  return { ...original, login: vi.fn(), verifyFactor: vi.fn(), redeemHandoff: vi.fn(), peekHandoff: vi.fn(), followHandoff: vi.fn() };
});
vi.mock('../../api/public', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/public')>();
  return { ...original, tenantHost: vi.fn() };
});

/** 034 (T017; MVP v1.30 §25 L13, §6 rule 27): the sign-in page on a clinic's address, the hand-over and its landing page. */
describe('sign-in on a clinic address', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.followHandoff).mockReset();
    vi.mocked(publicApi.tenantHost).mockReset();
  });

  it('shows the clinic’s name in the page language', async () => {
    vi.mocked(publicApi.tenantHost).mockResolvedValue({ slug: 'smile', name: 'Smile Dental', name_ar: 'سمايل', has_logo: false });
    renderAnonymous(<Login />, '/login');
    expect(await screen.findByText('Smile Dental')).toBeInTheDocument();
  });

  it('says so when no clinic uses the address, with a link to the main sign-in', async () => {
    vi.mocked(publicApi.tenantHost).mockRejectedValue(makeApiError(404, 'Not found', {}, { code: 'unknown_address', main_url: 'https://app.example.com' }));
    renderAnonymous(<Login />, '/login');
    expect(await screen.findByRole('heading', { name: 'Address not in use' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the main sign-in' })).toHaveAttribute('href', 'https://app.example.com/login');
  });

  it('keeps the ordinary sign-in on any other 404 (an older API, a misrouted proxy)', async () => {
    vi.mocked(publicApi.tenantHost).mockRejectedValue(makeApiError(404, 'Route not found', {}, { code: 'route_not_found' }));
    renderAnonymous(<Login />, '/login');
    // 064: the sign-in form asks for the sign-in name.
    expect(await screen.findByLabelText(/^Username/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Address not in use' })).toBeNull();
  });

  it('follows a hand-over instead of opening a session', async () => {
    vi.mocked(publicApi.tenantHost).mockResolvedValue({ main: true });
    const handoff = { handoff: { url: 'https://smile.example.com/auth/handoff#code=abc', expires_in: 60 } };
    vi.mocked(authApi.login).mockResolvedValue(handoff);
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/^Username/), 'doc@clinic.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(authApi.followHandoff).toHaveBeenCalledWith(handoff));
  });
});

describe('<AuthHandoff>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.redeemHandoff).mockReset();
    vi.mocked(authApi.peekHandoff).mockReset();
  });

  // todo-later 652: the code is read from the fragment (and the fragment cleared), looked at without being spent, and redeemed once on Continue
  it('redeems the code from the address fragment once, on Continue, and clears it', async () => {
    window.history.replaceState(null, '', '/auth/handoff#code=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    vi.mocked(authApi.peekHandoff).mockResolvedValue({ name: 'Admin User', name_ar: null, email: adminUser.email });
    vi.mocked(authApi.redeemHandoff).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<AuthHandoff />, '/auth/handoff');
    expect(authApi.redeemHandoff).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(authApi.redeemHandoff).toHaveBeenCalledWith('abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'));
    expect(authApi.redeemHandoff).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('');
  });

  it('explains an expired or used link', async () => {
    window.history.replaceState(null, '', '/auth/handoff#code=used');
    vi.mocked(authApi.peekHandoff).mockRejectedValue(makeApiError(401, 'Invalid'));
    renderAnonymous(<AuthHandoff />, '/auth/handoff');
    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    expect(authApi.redeemHandoff).not.toHaveBeenCalled();
  });
});
