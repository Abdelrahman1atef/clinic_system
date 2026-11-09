import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import AuthHandoff from '../../pages/AuthHandoff';
import * as authApi from '../../api/auth';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

/**
 * 034 (MVP v1.30 §6 rule 27) + todo-later 652: the end of a hand-over. The page never signs anyone in from a link alone: it clears the fragment, asks who the code is for (a read
 * that spends nothing) and signs in only on *Continue* - so a link someone else made, a code for THEIR account, cannot sign a visitor into it unasked.
 */
vi.mock('../../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/auth')>();
  return { ...actual, peekHandoff: vi.fn(), redeemHandoff: vi.fn() };
});

const CODE = 'A'.repeat(43);
const Where = () => <p>at {useLocation().pathname}</p>;

const open = (hash: string = `#code=${CODE}`) => {
  window.history.replaceState(null, '', `/auth/handoff${hash}`);
  return renderPage(<AuthHandoff />, { route: '/auth/handoff', path: '/auth/handoff', extraRoutes: <Route path="/dashboard" element={<Where />} /> });
};

describe('<AuthHandoff>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.peekHandoff).mockReset();
    vi.mocked(authApi.redeemHandoff).mockReset();
  });

  it('asks who the code signs in, clears the fragment, and signs nobody in until Continue', async () => {
    vi.mocked(authApi.peekHandoff).mockResolvedValue({ name: 'Sara Ali', name_ar: 'سارة علي', email: 'sara@clinic.test' });
    open();
    expect(await screen.findByText(/sign in to this clinic as Sara Ali \(sara@clinic.test\)/)).toBeInTheDocument();
    expect(authApi.peekHandoff).toHaveBeenCalledWith(CODE);
    expect(authApi.redeemHandoff).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Not you/ })).toHaveAttribute('href', '/login');
  });

  it('redeems once, on Continue, and goes to the dashboard', async () => {
    vi.mocked(authApi.peekHandoff).mockResolvedValue({ name: 'Sara Ali', name_ar: null, email: 'sara@clinic.test' });
    vi.mocked(authApi.redeemHandoff).mockResolvedValue({ user: adminUser, token: 't', expires_in: 900 } as never);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(authApi.redeemHandoff).toHaveBeenCalledTimes(1));
    expect(authApi.redeemHandoff).toHaveBeenCalledWith(CODE);
    expect(await screen.findByText('at /dashboard')).toBeInTheDocument();
  });

  it('names the person in Arabic in the Arabic interface', async () => {
    await switchLanguage('ar');
    vi.mocked(authApi.peekHandoff).mockResolvedValue({ name: 'Sara Ali', name_ar: 'سارة علي', email: 'sara@clinic.test' });
    open();
    expect(await screen.findByText(/باسم سارة علي \(sara@clinic.test\)/)).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('says the link is spent or expired when the peek is refused, and offers no Continue', async () => {
    vi.mocked(authApi.peekHandoff).mockRejectedValue(new ApiError(401, 'x'));
    open();
    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(authApi.redeemHandoff).not.toHaveBeenCalled();
  });

  it('says so at once for an address with no code, and calls nothing', async () => {
    open('');
    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    expect(authApi.peekHandoff).not.toHaveBeenCalled();
    expect(authApi.redeemHandoff).not.toHaveBeenCalled();
  });

  it('shows the refusal if the code was spent between the look and the click, and lets the person go back to sign-in', async () => {
    vi.mocked(authApi.peekHandoff).mockResolvedValue({ name: 'Sara Ali', name_ar: null, email: 'sara@clinic.test' });
    vi.mocked(authApi.redeemHandoff).mockRejectedValue(new ApiError(401, 'gone'));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to sign/i })).toHaveAttribute('href', '/login');
  });
});
