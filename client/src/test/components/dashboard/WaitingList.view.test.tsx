import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WaitingList } from '../../../components/dashboard/WaitingList';
import type { TodayBoardState } from '../../../components/appointments/useTodayBoard';
import { getPreference, resetPreferences } from '../../../preferences/store';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { doctorUser } from '../../mocks/api';
import { deskUser, waitingBoard, waitingCard } from '../appointments/waitingFixtures';

vi.mock('../../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/appointments')>()), calls: vi.fn().mockResolvedValue({ call_mode: 'table', calls: [] }) }));
vi.mock('../../../api/invoices');
vi.mock('../../../api/waitlist', () => ({ list: vi.fn().mockResolvedValue({ items: [], total: 0 }) }));

const stateOf = (cards = [waitingCard('a', 'checked_in', { ticket: 1 }), waitingCard('s', 'scheduled'), waitingCard('x', 'no_show')]): TodayBoardState =>
  ({ data: waitingBoard(cards), loading: false, error: null, updatedAt: new Date(), refresh: vi.fn().mockResolvedValue(undefined) }) as unknown as TodayBoardState;

/** 041 (MVP v1.40 §8 rule 27; spec US2): the table by default, the cards behind a Table / Cards switch remembered per user. */
describe('<WaitingList> — Table / Cards', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    resetPreferences();
  });

  it('opens as the table of arrivals; not arrived and no-show stay as cards below', async () => {
    renderPage(<WaitingList board={stateOf()} onOpen={vi.fn()} />, { user: deskUser });
    expect(await screen.findByRole('table', { name: 'Waiting room' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Table' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('article', { name: /Patient s/ })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: /Patient a/ })).toBeNull();
  });

  it('gives the doctor the shared table, status filters and cards', async () => {
    const user = userEvent.setup();
    renderPage(<WaitingList board={stateOf()} onOpen={vi.fn()} />, { user: doctorUser });
    expect(await screen.findByRole('table', { name: 'Waiting room' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Waiting/, checked: true })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^All/ })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Cards' }));
    expect(screen.getByRole('article', { name: /Patient a/ })).toBeInTheDocument();
  });

  it('switching to Cards shows today\'s cards and is remembered as the user\'s preference', async () => {
    const user = userEvent.setup();
    renderPage(<WaitingList board={stateOf()} onOpen={vi.fn()} />, { user: deskUser });
    await user.click(await screen.findByRole('radio', { name: 'Cards' }));
    expect(screen.queryByRole('table', { name: 'Waiting room' })).toBeNull();
    expect(screen.getByRole('article', { name: /Patient a/ })).toBeInTheDocument();
    expect(getPreference('waiting_view')).toBe('cards');
  });

  it('keeps the closed-visit selection when switching to cards', async () => {
    const user = userEvent.setup();
    renderPage(<WaitingList board={stateOf([waitingCard('a', 'in_progress'), waitingCard('d', 'completed')])} onOpen={vi.fn()} />, { user: deskUser });
    await user.click(screen.getByRole('radio', { name: /^Closed visits/ }));
    await user.click(screen.getByRole('radio', { name: 'Cards' }));
    expect(screen.getByRole('radio', { name: /^Closed visits/, checked: true })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /Patient d/ })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: /Patient a/ })).toBeNull();
  });

  it('keeps an open follow-up visit in Waiting with its actions and no chair label', async () => {
    const user = userEvent.setup();
    const card = waitingCard('f', 'in_progress', { visit_category: 'follow_up' });
    renderPage(<WaitingList board={stateOf([card])} onOpen={vi.fn()} />, { user: deskUser });
    await user.click(await screen.findByRole('radio', { name: 'Cards' }));
    const waiting = screen.getByRole('group', { name: 'Waiting' });
    expect(waiting).toHaveTextContent('Patient f');
    expect(screen.getByRole('button', { name: 'Call patient' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.queryByText(/in chair/i)).toBeNull();
  });
});
