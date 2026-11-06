import { describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance } from 'vitest';
import axios from 'axios';
import api, { SESSION_EXPIRED_EVENT, applySession, clearSession, refreshAccessToken, setTokenGetter } from '../api/client';
import { t } from './setup';

/**
 * Audit 2026-10-19 (A1-2 / A13-02): the console's silent refresh ends the session — in every tab — only when the API
 * refuses it (401/403). No answer, a 5xx while a deploy restarts the API, or a 429 keeps the session; the request that
 * waited for the refresh fails the way the refresh did, once (no loop).
 */
const fail = (config: any, status: number, message: string, error?: unknown) => {
  const err: any = new Error(message);
  err.config = config;
  err.isAxiosError = true;
  err.response = { status, data: { status: 'error', message, error }, headers: {}, config };
  return err;
};

const noResponse = () => {
  const err: any = new Error('Network Error');
  err.isAxiosError = true;
  err.config = { url: '/auth/refresh' };
  err.request = {};
  return err;
};

describe('console silent refresh', () => {
  let postSpy: MockInstance<typeof axios.post>;
  let expired: Mock<(event: Event) => void>; // vitest 5: a bare vi.fn() is no longer assignable to an event listener
  let seenTokens: Array<string | undefined>;

  beforeEach(() => {
    setTokenGetter();
    clearSession({ broadcast: false });
    postSpy = vi.spyOn(axios, 'post');
    expired = vi.fn<(event: Event) => void>();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    seenTokens = [];
    api.defaults.adapter = async (config: any) => {
      seenTokens.push((config.headers.get('Authorization') as string | undefined) ?? undefined);
      throw fail(config, 401, 'Authentication required');
    };
  });
  afterEach(() => {
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
    api.defaults.adapter = axios.defaults.adapter;
    postSpy.mockRestore();
    clearSession({ broadcast: false });
  });

  it('a refused refresh (401) ends the session as before', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(fail({ url: '/auth/refresh' }, 401, 'Session expired'));
    await expect(api.get('/tenants')).rejects.toMatchObject({ status: 401, message: 'Authentication required' });
    expect(expired).toHaveBeenCalledTimes(1);
    // The token went with the session: the next request carries none.
    await expect(api.get('/tenants')).rejects.toBeTruthy();
    expect(seenTokens).toEqual(['Bearer old', undefined]);
  });

  it('a 403 from the refresh (the same-site check) ends the session too', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(fail({ url: '/auth/refresh' }, 403, 'Cross-site request'));
    await expect(refreshAccessToken()).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no response', noResponse, { status: 0, message: t('errors.network') }],
    ['503', () => fail({ url: '/auth/refresh' }, 503, 'Service Unavailable'), { status: 503 }],
    ['502', () => fail({ url: '/auth/refresh' }, 502, 'Bad Gateway'), { status: 502 }],
    ['429', () => fail({ url: '/auth/refresh' }, 429, 'Too many requests', { retry_after_seconds: 30 }), { status: 429, message: 'Too many requests', retryAfterSeconds: 30 }],
  ])('%s: keeps the session — no expiry event, the token stays, one refresh and one try', async (_label, refreshError, expected) => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(refreshError());
    await expect(api.get('/tenants')).rejects.toMatchObject(expected);
    expect(expired).not.toHaveBeenCalled();
    expect(postSpy).toHaveBeenCalledTimes(1);
    await expect(api.get('/tenants')).rejects.toBeTruthy();
    expect(seenTokens).toEqual(['Bearer old', 'Bearer old']);
  });

  it('once the API is back, the same session refreshes as usual', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValueOnce(fail({ url: '/auth/refresh' }, 504, 'Gateway Timeout'));
    await expect(refreshAccessToken()).rejects.toBeTruthy();
    postSpy.mockResolvedValueOnce({ data: { data: { access_token: 'new', expires_in: 900 } } } as any);
    await expect(refreshAccessToken()).resolves.toBe('new');
    expect(expired).not.toHaveBeenCalled();
  });
});
