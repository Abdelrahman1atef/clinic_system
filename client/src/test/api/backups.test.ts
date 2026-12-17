import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AxiosRequestConfig } from 'axios';
import api from '../../api/client';
import { getStatus, STATUS_TIMEOUT_MS } from '../../api/backups';
import { routeCacheFor } from '../../api/cache/routes';

/**
 * T071-02 review: the backup status must not be able to hang the screen that shows it. The page renders a "could not read" state when the request
 * fails, but a request the server never answers never fails - so the request carries its own deadline, and this is that deadline.
 *
 * Scope of these tests, stated so they are not read as covering more: `api.get` is mocked here, so they prove the **promise** half - that the
 * deadline exists, fires, and is cleared. They cannot see the transport. That the abort reaches the network is axios's own `config.signal`
 * handling; nothing in this file or in the app's cache adapter intercepts it today, and the test below is what keeps that true.
 */
vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }));

describe('backupApi.getStatus', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives up after its deadline instead of waiting forever', async () => {
    // A server that accepts the request and never answers: the promise settles only because the deadline aborts it.
    vi.mocked(api.get).mockImplementation(
      (_url: string, config?: AxiosRequestConfig<unknown, unknown>) =>
        new Promise((_resolve, reject) => {
          // The optional call on `addEventListener` is deliberate: this project's `AbortSignal` types the method as possibly absent, and TS2722
          // is the compiler asking for exactly that.
          config?.signal?.addEventListener?.('abort', () => reject(new Error('canceled')));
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

describe('the backup status is not cached by the API client', () => {
  it('has no cache policy, so the deadline cannot be bypassed by a fallback', () => {
    // The hazard this pins: a canceled request is an axios error with no response, and the cache layer reads exactly that shape as a connection
    // failure. Give `/backups/status` a route policy with a fallback and a timeout would answer with a stale status, shown as fresh, with no
    // failing test anywhere. Adding one now fails here, and the person adding it has to think about the deadline.
    expect(routeCacheFor('/backups/status')).toBeNull();
  });
});
