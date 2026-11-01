import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SessionWatch, { IDLE_LIMIT_MS, WARN_BEFORE_MS } from '../../layout/SessionWatch';
import * as client from '../../api/client';
import * as authApi from '../../api/auth';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/auth');
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), lastInputAt: vi.fn(), noteInput: vi.fn(), inSupportMode: vi.fn(() => false) }));

const idleFor = (ms: number) => vi.mocked(client.lastInputAt).mockReturnValue(Date.now() - ms);
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
};

/** SEC-05 (finish plan D1): two minutes before the one-hour idle limit a bar warns, with *Stay signed in*. */
describe('session watch (SEC-05)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(client.inSupportMode).mockReturnValue(false);
    vi.mocked(authApi.tenantStatus).mockResolvedValue({ organization: { id: 'o', status: 'active', banner: null } });
  });
  afterEach(() => vi.useRealTimers());

  it('shows nothing while the session is active', async () => {
    idleFor(10 * 60 * 1000);
    renderPage(<SessionWatch />, { user: adminUser });
    await tick();
    expect(screen.queryByTestId('session-watch')).toBeNull();
  });

  it('warns in the last two minutes, and Stay signed in makes one request and hides the bar', async () => {
    idleFor(IDLE_LIMIT_MS - WARN_BEFORE_MS + 30_000);
    renderPage(<SessionWatch />, { user: adminUser });
    await tick();
    expect(await screen.findByText(/You will be signed out in about 2 min/)).toBeInTheDocument();
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Stay signed in' }));
    expect(client.noteInput).toHaveBeenCalled();
    expect(authApi.tenantStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('session-watch')).toBeNull();
  });

  it('says nothing in a support session, and reads in Arabic', async () => {
    idleFor(IDLE_LIMIT_MS - 60_000);
    vi.mocked(client.inSupportMode).mockReturnValue(true);
    const { unmount } = renderPage(<SessionWatch />, { user: adminUser });
    await tick();
    expect(screen.queryByTestId('session-watch')).toBeNull();
    unmount();

    vi.mocked(client.inSupportMode).mockReturnValue(false);
    await switchLanguage('ar');
    renderPage(<SessionWatch />, { user: adminUser });
    await tick();
    expect(await screen.findByRole('button', { name: 'ابقَ مسجّلاً' })).toBeInTheDocument();
  });
});
