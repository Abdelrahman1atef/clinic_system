import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import axios from 'axios';
import api, { ApiError, setTokenGetter } from '../../api/client';
import { getConnectionSnapshot, setLocalLogHint, unexpectedErrorMessage, __resetConnectionForTests } from '../../api/connection';

/**
 * 026 (R28, D17, FR-041/FR-042): the connection store + the interceptor's retry behaviour.
 * - A read (GET/HEAD) that gets no response or a 502/503/504 is retried with increasing waits
 *   (1, 2, 4, 8, 15 s) and finally rejects as `errors.service_unavailable` (503) once the budget is spent.
 * - A write is never retried — it may already have gone through — and fails immediately.
 * - 429 is untouched: it still carries `retryAfterSeconds` and never marks the service as restarting.
 * - `online`/`service` are exposed through `getConnectionSnapshot()`; the browser's own `online`/`offline`
 *   events drive `online` independently of any request.
 * - Any successful response clears a `restarting` state back to `ok`.
 */
const fail = (config: unknown, status: number, data: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
  const error: any = new Error('Request failed');
  error.config = config;
  error.isAxiosError = true;
  error.response = { status, data: { status: 'error', message: 'x', ...data }, headers, config };
  return error;
};

const noResponse = (config: unknown) => {
  const error: any = new Error('Network Error');
  error.config = config;
  error.isAxiosError = true;
  return error;
};

const ok = (config: any) => ({ data: { status: 'success', data: {} }, status: 200, statusText: 'OK', headers: {}, config });

describe('connection store + the retry interceptor (026 R28)', () => {
  beforeEach(() => {
    setTokenGetter(() => null);
    __resetConnectionForTests();
  });
  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
    setTokenGetter();
    __resetConnectionForTests();
    vi.useRealTimers();
  });

  it('does not call a kept answer an outage: a cache fallback marks saved data, not a restarting service (#249)', async () => {
    // #249: the fallback branch used to set `restarting`, so a read that threw and was answered from the cache raised the "service unavailable" banner -
    // "check whether it was saved" - on screens where every request had answered. The two states are now separate, and this is the assertion that keeps them
    // separate: revert the branch and `service` goes back to 'restarting'.
    api.defaults.adapter = async (config: any) => ({
      data: { status: 'success', data: { rows: [] } },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      cacheInfo: { source: 'fallback', storedAt: Date.now(), stale: true },
    });

    await api.get('/billing/invoices');

    const snapshot = getConnectionSnapshot();
    expect(snapshot.service).toBe('ok');
    expect(snapshot.data).toBe('saved');
  });

  it('a network answer puts the page back on live data', async () => {
    api.defaults.adapter = async (config: any) => ({
      data: { status: 'success', data: {} },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      cacheInfo: { source: 'fallback', storedAt: Date.now(), stale: true },
    });
    await api.get('/billing/invoices');
    expect(getConnectionSnapshot().data).toBe('saved');

    api.defaults.adapter = async (config: any) => ok(config);
    await api.get('/patients');
    expect(getConnectionSnapshot().data).toBe('live');
  });

  it('retries a GET at 1, 2, 4, 8, then 15 s, then rejects as service_unavailable', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let calls = 0;
    api.defaults.adapter = async (config) => {
      calls += 1;
      throw fail(config, 503);
    };

    const result = api.get('/patients').catch((err) => err);

    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    expect(getConnectionSnapshot().service).toBe('restarting');

    const delays = [1000, 2000, 4000, 8000, 15000];
    for (let i = 0; i < delays.length; i++) {
      await vi.advanceTimersByTimeAsync(delays[i]);
      expect(calls).toBe(i + 2);
    }

    const err = await result;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(503);
    expect(err.message).toBe('The service is temporarily unavailable — please try again shortly.');
  }, 10000);

  it('a read also retries on no response at all (not only 502/503/504)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let calls = 0;
    api.defaults.adapter = async (config) => {
      calls += 1;
      if (calls < 2) throw noResponse(config);
      return ok(config);
    };
    const result = api.get('/patients');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    await expect(result).resolves.toBeDefined();
  });

  it('does not retry a write — it fails immediately and the service is marked restarting', async () => {
    let calls = 0;
    api.defaults.adapter = async (config) => {
      calls += 1;
      throw fail(config, 503);
    };
    await expect(api.post('/patients', {})).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(1);
    expect(getConnectionSnapshot().service).toBe('restarting');
  });

  it('a write with no response at all also fails immediately, without waiting', async () => {
    let calls = 0;
    api.defaults.adapter = async (config) => {
      calls += 1;
      throw noResponse(config);
    };
    await expect(api.put('/patients/1', {})).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(1);
  });

  it('429 carries retryAfterSeconds and never marks the service as restarting', async () => {
    api.defaults.adapter = async (config) =>
      Promise.reject(fail(config, 429, { error: { retry_after_seconds: 300 }, message: 'Too many attempts — try again in 5 minutes' }, { 'retry-after': '300' }));
    await expect(api.get('/auth/login')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 300 });
    expect(getConnectionSnapshot().service).toBe('ok');
  });

  it('reflects the browser online/offline events', () => {
    expect(getConnectionSnapshot().online).toBe(true);
    window.dispatchEvent(new Event('offline'));
    expect(getConnectionSnapshot().online).toBe(false);
    window.dispatchEvent(new Event('online'));
    expect(getConnectionSnapshot().online).toBe(true);
  });

  it('the first success after a failure resets the service back to ok', async () => {
    api.defaults.adapter = async (config) => {
      throw fail(config, 503);
    };
    await expect(api.post('/patients', {})).rejects.toMatchObject({ status: 503 });
    expect(getConnectionSnapshot().service).toBe('restarting');

    api.defaults.adapter = async (config) => ok(config);
    await api.get('/patients');
    expect(getConnectionSnapshot().service).toBe('ok');
  });
});

describe("the sentence under a server error (#358)", () => {
  afterEach(() => setLocalLogHint(null));

  it("names the installation's own record on a clinic's machine", () => {
    setLocalLogHint('The details are in C:\\ProgramData\\Kelancare\\Logs\\clinic-errors.log');
    const message = unexpectedErrorMessage('WDEZCSNF');
    expect(message).toContain('WDEZ-CSNF');
    expect(message).toContain('C:\\ProgramData\\Kelancare\\Logs\\clinic-errors.log');
  });

  it('adds nothing where the installation has not said it is local', () => {
    setLocalLogHint(null);
    expect(unexpectedErrorMessage('WDEZCSNF')).not.toContain('clinic-errors.log');
  });
});
