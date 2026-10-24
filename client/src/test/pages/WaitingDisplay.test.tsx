import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WaitingDisplay from '../../pages/WaitingDisplay';
import * as appointmentsApi from '../../api/appointments';
import * as callSound from '../../components/appointments/callSound';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/appointments')>()), calls: vi.fn() }));
vi.mock('../../components/appointments/callSound', () => ({ playChime: vi.fn(), unlockSound: vi.fn(), noteInteraction: vi.fn(), hasInteracted: () => true }));

const callOf = (n: number, at: string, doctor = 'Dina Doctor'): appointmentsApi.CallEntry => ({
  appointment_id: `a${n}`, ticket_number: n, called_at: at, call_count: 1, called_by_id: 'u3',
  provider: { id: 'u2', name: doctor, name_ar: null }, room: { id: 'r1', name: `Room ${n}` },
});

/** 041 (MVP v1.40 §8 rule 26; spec US5): the waiting-hall screen — the latest call large, five before it, no patient detail. */
describe('<WaitingDisplay>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(appointmentsApi.calls).mockReset();
    vi.mocked(callSound.playChime).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('shows the latest ticket large with doctor and room, the previous calls below, and chimes on a new call after Start', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const older = Array.from({ length: 6 }, (_, i) => callOf(i + 1, `2026-10-24T07:0${i}:00.000Z`)).reverse();
    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'display', calls: older });
    renderPage(<WaitingDisplay />, { route: '/waiting-display', path: '/waiting-display' });

    const latest = await screen.findByTestId('latest-call');
    expect(latest).toHaveTextContent('6');
    expect(latest).toHaveTextContent('Dina Doctor');
    expect(latest).toHaveTextContent('Room 6');
    expect(screen.getAllByTestId('previous-call')).toHaveLength(5);

    await user.click(screen.getByRole('button', { name: 'Start' }));
    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'display', calls: [callOf(7, '2026-10-24T07:30:00.000Z'), ...older] });
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(await screen.findByText('7')).toBeInTheDocument();
    expect(callSound.playChime).toHaveBeenCalledTimes(1);
  });

  it('says the screen is off when the branch does not use it', async () => {
    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'table', calls: [] });
    renderPage(<WaitingDisplay />, { route: '/waiting-display', path: '/waiting-display' });
    expect(await screen.findByText('The waiting-hall screen is off for this branch.')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'display', calls: [callOf(3, '2026-10-24T07:00:00.000Z')] });
    renderPage(<WaitingDisplay />, { route: '/waiting-display', path: '/waiting-display' });
    expect(await screen.findByRole('button', { name: 'ابدأ' })).toBeInTheDocument();
  });
});
