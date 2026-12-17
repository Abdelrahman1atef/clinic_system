import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import api from '../../api/client';
import { getStatus, STATUS_TIMEOUT_MS } from '../../api/backups';

/**
 * T071-02 review: the backup status must not be able to hang the screen that shows it. The page renders a "could not read" state when the request
 * fails, but a request the server never answers never fails - so the request carries its own deadline, and this is that deadline.
 */
vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }));

describe('backupApi.getStatus', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives up after its deadline instead of waiting forever', async () => {
    // A server that accepts the request and never answers: the promise settles only because the deadline aborts it.
    vi.mocked(api.get).mockImplementation((_url: string, config?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        config?.signal?.addEventListener('abort', () => reject(new Error('canceled')));
      }),
    );
    const pending = getStatus();
    const settled = vi.fn();
    void pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(STATUS_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).rejects.toThrow();
  });

  it('clears the deadline when the answer arrives, so nothing aborts afterwards', async () => {
    const status = { health: 'ok', last_success: null, last_failure: null, runs_recorded: 0, expected_interval_hours: 1, stale_after_hours: 2 };
    vi.mocked(api.get).mockResolvedValue({ data: status });
    await expect(getStatus()).resolves.toEqual(status);
    // A leaked timer would fire here and abort a request that is already done; the assertion is that nothing throws and the count is zero.
    expect(vi.getTimerCount()).toBe(0);
  });
});
