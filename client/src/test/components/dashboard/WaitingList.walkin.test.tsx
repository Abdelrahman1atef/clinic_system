import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WaitingList } from '../../../components/dashboard/WaitingList';
import * as providersApi from '../../../api/providers';
import * as waitlistApi from '../../../api/waitlist';
import type { TodayBoardState } from '../../../components/appointments/useTodayBoard';
import { adminUser } from '../../mocks/api';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/waitlist', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/waitlist')>()), list: vi.fn() }));

const board = (date: string): TodayBoardState => ({
  data: { date, branch_id: 'br1', holiday: null, providers: [], cards: [] },
  error: null,
  loading: false,
  updatedAt: new Date(),
  refresh: vi.fn(async () => undefined),
});

/** 037 (MVP v1.33 §8 rule 21; contracts/ui.md *Waiting room*): *Walk-in* in the waiting room, on today only. */
describe('<WaitingList> — 037 Walk-in', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(waitlistApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  });

  it('offers Walk-in on today to who may book, opening the walk-in dialog with the patient search', async () => {
    const user = userEvent.setup();
    const today = localToday();
    renderPage(<WaitingList board={board(today)} onOpen={vi.fn()} date={today} onDateChange={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Walk-in' }));
    expect(await screen.findByRole('dialog', { name: 'Walk-in check-in' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: /search/i })).toBeInTheDocument();
  });

  it('offers no Walk-in on another day or without the booking grant', () => {
    const yesterday = addDays(localToday(), -1);
    const { unmount } = renderPage(<WaitingList board={board(yesterday)} onOpen={vi.fn()} date={yesterday} onDateChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Walk-in' })).toBeNull();
    unmount();
    const reader = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'appointments:create') };
    renderPage(<WaitingList board={board(localToday())} onOpen={vi.fn()} date={localToday()} onDateChange={vi.fn()} />, { user: reader as typeof adminUser });
    expect(screen.queryByRole('button', { name: 'Walk-in' })).toBeNull();
  });
});
