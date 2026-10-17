import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SupportSessionBanner, { countdown } from '../../layout/SupportSessionBanner';
import * as authApi from '../../api/auth';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/auth');

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const withSession = (mode: 'read_only' | 'full', endsAt: string) => ({
  ...adminUser,
  support_session: { id: 's1', mode, operator_name: 'Sam Support', ends_at: endsAt },
});

/** 028 T080 (MVP v1.23 section 25 P51): the clinic app says so, on every page, while a support session runs. */
describe('<SupportSessionBanner>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(authApi.endSupportSession).mockReset().mockResolvedValue(undefined);
    vi.mocked(authApi.logout).mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it('renders nothing in an ordinary session', () => {
    renderPage(<SupportSessionBanner />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('names the operator, the acted-as user, the mode and the time left', () => {
    renderPage(<SupportSessionBanner />, { user: withSession('read_only', inMinutes(30)) });
    expect(screen.getByText(/Sam Support is acting as Admin User \(read-only\)/)).toBeInTheDocument();
    expect(screen.getByText(/\d\d:\d\d left/)).toBeInTheDocument();
  });

  it('says full access for a full session', () => {
    renderPage(<SupportSessionBanner />, { user: withSession('full', inMinutes(10)) });
    expect(screen.getByText(/\(full access\)/)).toBeInTheDocument();
  });

  it('counts down every second', () => {
    vi.useFakeTimers();
    const ends = new Date(Date.now() + 61_000).toISOString();
    renderPage(<SupportSessionBanner />, { user: withSession('read_only', ends) });
    expect(screen.getByText('01:01 left')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByText('00:59 left')).toBeInTheDocument();
  });

  it('never shows a negative time', () => {
    expect(countdown(-5000)).toBe('00:00');
    expect(countdown(125_000)).toBe('02:05');
  });

  it('ends the session from the banner (End session)', async () => {
    renderPage(<SupportSessionBanner />, { user: withSession('read_only', inMinutes(30)) });
    await userEvent.click(screen.getByRole('button', { name: t('support_session.end') }));
    // A tab that is not in support mode signs out through the ordinary route; the support tab's own end is covered in api tests.
    expect(vi.mocked(authApi.logout).mock.calls.length + vi.mocked(authApi.endSupportSession).mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});
