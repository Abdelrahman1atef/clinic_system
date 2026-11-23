import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WaitingDisplay from '../../pages/WaitingDisplay';
import * as waitingDisplayApi from '../../api/waitingDisplay';
import { ApiError } from '../../api/client';
import * as callSound from '../../components/appointments/callSound';
import { renderAnonymous } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/waitingDisplay', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/waitingDisplay')>()), calls: vi.fn() }));
vi.mock('../../components/appointments/callSound', () => ({ playChime: vi.fn(), unlockSound: vi.fn(), noteInteraction: vi.fn(), hasInteracted: () => true }));

const KEY = '11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRS';
const callOf = (n: number, at: string, doctor = 'Dina Doctor'): waitingDisplayApi.HallCall => ({
  appointment_id: `a${n}`, ticket_number: n, called_at: at, call_count: 1,
  provider: { id: 'u2', name: doctor, name_ar: null }, room: { id: 'r1', name: `Room ${n}` },
});
const open = (route = `/waiting-display#key=${encodeURIComponent(KEY)}`) => renderAnonymous(<WaitingDisplay />, route);

/**
 * 041 (MVP v1.40 §8 rule 26) + 044 (MVP v1.42; audit 2026-10-25 TEN-01): the waiting-hall screen opens with the hall-screen link
 * from Branch settings — no staff sign-in — and reads only the calls (ticket, doctor, room; never a patient).
 */
describe('<WaitingDisplay>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(waitingDisplayApi.calls).mockReset();
    vi.mocked(callSound.playChime).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('reads the calls with the link\'s key, keeps the key for the next start, and chimes on a new call after Start', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const older = Array.from({ length: 6 }, (_, i) => callOf(i + 1, `2026-10-24T07:0${i}:00.000Z`)).reverse();
    vi.mocked(waitingDisplayApi.calls).mockResolvedValue({ call_mode: 'display', calls: older });
    open();

    const latest = await screen.findByTestId('latest-call');
    expect(latest).toHaveTextContent('6');
    expect(latest).toHaveTextContent('Dina Doctor');
    expect(latest).toHaveTextContent('Room 6');
    expect(screen.getAllByTestId('previous-call')).toHaveLength(5);
    expect(waitingDisplayApi.calls).toHaveBeenCalledWith(KEY);
    expect(localStorage.getItem(waitingDisplayApi.DISPLAY_KEY_STORAGE)).toBe(KEY);

    // Owner's request 2026-11-23: until the button is pressed the screen says in large type that the sound is off.
    expect(screen.getByTestId('sound-needed')).toHaveTextContent('Sound is off');
    await user.click(screen.getByRole('button', { name: 'Turn on screen and sound' }));
    // The click plays the chime once, so whoever starts the screen hears it works; then the screen shows Sound on and Test sound.
    expect(callSound.playChime).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('sound-needed')).toBeNull();
    expect(screen.getByTestId('sound-on')).toHaveTextContent('Sound on');
    vi.mocked(waitingDisplayApi.calls).mockResolvedValue({ call_mode: 'display', calls: [callOf(7, '2026-10-24T07:30:00.000Z'), ...older] });
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(await screen.findByText('7')).toBeInTheDocument();
    expect(callSound.playChime).toHaveBeenCalledTimes(2);
    expect(callSound.playChime).toHaveBeenLastCalledWith({ loud: true });
    await user.click(screen.getByRole('button', { name: 'Test sound' }));
    expect(callSound.playChime).toHaveBeenCalledTimes(3);
  });

  it('starts again from the kept key when the TV reloads without the link', async () => {
    localStorage.setItem(waitingDisplayApi.DISPLAY_KEY_STORAGE, KEY);
    vi.mocked(waitingDisplayApi.calls).mockResolvedValue({ call_mode: 'display', calls: [callOf(3, '2026-10-24T07:00:00.000Z')] });
    open('/waiting-display');
    expect(await screen.findByTestId('latest-call')).toHaveTextContent('3');
    expect(waitingDisplayApi.calls).toHaveBeenCalledWith(KEY);
  });

  it('without a link it explains where the link comes from and reads nothing', async () => {
    open('/waiting-display');
    expect(await screen.findByText(/opens with its link from Branch settings/)).toBeInTheDocument();
    expect(waitingDisplayApi.calls).not.toHaveBeenCalled();
  });

  it('a removed link stops the screen and forgets the key', async () => {
    vi.mocked(waitingDisplayApi.calls).mockRejectedValue(new ApiError(401, 'Unauthorized'));
    open();
    expect(await screen.findByText(/This screen's link was removed/)).toBeInTheDocument();
    expect(localStorage.getItem(waitingDisplayApi.DISPLAY_KEY_STORAGE)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    await waitFor(() => expect(waitingDisplayApi.calls).toHaveBeenCalledTimes(1));
  });

  it('says the screen is off when the branch does not use it', async () => {
    vi.mocked(waitingDisplayApi.calls).mockResolvedValue({ call_mode: 'table', calls: [] });
    open();
    expect(await screen.findByText('The waiting-hall screen is off for this branch.')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(waitingDisplayApi.calls).mockResolvedValue({ call_mode: 'display', calls: [callOf(3, '2026-10-24T07:00:00.000Z')] });
    open();
    expect(await screen.findByRole('button', { name: 'تشغيل الشاشة والصوت' })).toBeInTheDocument();
  });
});
