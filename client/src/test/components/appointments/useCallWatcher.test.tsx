import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCallWatcher } from '../../../components/appointments/useCallWatcher';
import * as appointmentsApi from '../../../api/appointments';
import * as callSound from '../../../components/appointments/callSound';

vi.mock('../../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/appointments')>()), calls: vi.fn() }));
vi.mock('../../../components/appointments/callSound', () => ({ playChime: vi.fn(), unlockSound: vi.fn(), noteInteraction: vi.fn(), hasInteracted: () => true }));

const entry = (id: string, at: string, by = 'someone-else'): appointmentsApi.CallEntry => ({
  appointment_id: id, ticket_number: 1, called_at: at, call_count: 1, called_by_id: by, provider: { id: 'u2', name: 'Dina', name_ar: null }, room: null,
});

/** 041 (MVP v1.40 §8 rule 26; spec FR-014): in the sound modes, a new call by someone else chimes once and reloads the board. */
describe('useCallWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(appointmentsApi.calls).mockReset();
    vi.mocked(callSound.playChime).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  const tick = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
  };

  it('chimes and reloads for a new call by someone else, never for the calls already there or the user\'s own', async () => {
    const onNewCall = vi.fn();
    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'sound', calls: [entry('a', '2026-10-24T07:00:00.000Z')] });
    renderHook(() => useCallWatcher({ mode: 'sound', branchId: 'br1', date: '2026-10-24', userId: 'me', onNewCall }));
    await tick();
    expect(callSound.playChime).not.toHaveBeenCalled();

    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'sound', calls: [entry('b', '2026-10-24T07:05:00.000Z'), entry('a', '2026-10-24T07:00:00.000Z')] });
    await tick();
    expect(callSound.playChime).toHaveBeenCalledTimes(1);
    expect(onNewCall).toHaveBeenCalledTimes(1);

    vi.mocked(appointmentsApi.calls).mockResolvedValue({ call_mode: 'sound', calls: [entry('c', '2026-10-24T07:09:00.000Z', 'me'), entry('b', '2026-10-24T07:05:00.000Z')] });
    await tick();
    expect(callSound.playChime).toHaveBeenCalledTimes(1);
    expect(onNewCall).toHaveBeenCalledTimes(2);
  });

  it('does not poll in the table-only mode', async () => {
    renderHook(() => useCallWatcher({ mode: 'table', branchId: 'br1', date: '2026-10-24', userId: 'me', onNewCall: vi.fn() }));
    await tick();
    expect(appointmentsApi.calls).not.toHaveBeenCalled();
  });
});
