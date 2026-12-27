import { describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance } from 'vitest';
import axios from 'axios';
import api, { ApiError, SESSION_EXPIRED_EVENT, applySession, clearSession, expiryReason, refreshAccessToken, setTokenGetter } from '../../api/client';
import { __resetConnectionForTests, getConnectionSnapshot } from '../../api/connection';
import { t } from '../setup';

/**
 * 026 (R4): the silent refresh goes through the `clinic_rt` cookie (no body token), the access token lives in
 * memory, and a refused refresh (401/403 — audit 2026-10-19 A1-2) clears the session and announces it. (Cross-tab
 * reuse, Web Locks fallback and the monotonic expiry clock are covered in depth by `session.test.ts`.)
 */
const ok = (config: any, data: unknown) => ({ data: { status: 'success', data }, status: 200, statusText: 'OK', headers: {}, config });
const fail = (config: any, status: number, message: string) => {
  const error: any = new Error(message);
  error.config = config;
  error.isAxiosError = true;
  error.response = { status, data: { status: 'error', message }, headers: {}, config };
  return error;
};

describe('silent refresh', () => {
  let postSpy: MockInstance<typeof axios.post>;

  beforeEach(() => {
    setTokenGetter();
    clearSession({ broadcast: false });
    postSpy = vi.spyOn(axios, 'post');
  });
  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
    postSpy.mockRestore();
    clearSession({ broadcast: false });
  });

  it('refreshes once for concurrent 401s and retries each request with the new token', async () => {
    applySession('old', 900, { broadcast: false });
    let refreshCalls = 0;
    postSpy.mockImplementation(async () => {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { data: { data: { token: 'new', expires_in: 900 } } } as any;
    });
    const seenTokens: string[] = [];
    api.defaults.adapter = async (config: any) => {
      const auth = config.headers.get('Authorization') as string;
      seenTokens.push(auth);
      if (auth === 'Bearer old') throw fail(config, 401, 'Authentication required');
      return ok(config, { url: config.url });
    };

    const [a, b, c] = await Promise.all([api.get('/patients'), api.get('/users'), api.get('/roles')]);
    expect(a.data).toEqual({ url: '/patients' });
    expect(b.data).toEqual({ url: '/users' });
    expect(c.data).toEqual({ url: '/roles' });
    expect(refreshCalls).toBe(1);
    expect(postSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/auth\/refresh$/),
      undefined,
      expect.objectContaining({ withCredentials: true })
    );
    expect(seenTokens.filter((t) => t === 'Bearer new')).toHaveLength(3);
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('clears the session and dispatches the expiry event when the refresh is refused (401)', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(fail({ url: '/auth/refresh' }, 401, 'Session expired'));
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    api.defaults.adapter = async (config: any) => {
      throw fail(config, 401, 'Authentication required');
    };
    await expect(api.get('/patients')).rejects.toMatchObject({ status: 401, message: 'Authentication required' });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('token')).toBeNull();
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  // Finish plan B3 (B2 polish): the refusal's code says why the session ended.
  it.each([['session_idle', 'idle'], ['session_expired', 'hours']])('names the reason when the refresh answers 401 %s', async (code, reason) => {
    applySession('old', 900, { broadcast: false });
    expect(expiryReason()).toBeNull();
    const error = fail({ url: '/auth/refresh' }, 401, 'Session ended');
    error.response.data.error = { code };
    postSpy.mockRejectedValue(error);
    await expect(refreshAccessToken()).rejects.toBeTruthy();
    expect(expiryReason()).toBe(reason);
    applySession('next', 900, { broadcast: false }); // a new sign-in forgets it
    expect(expiryReason()).toBeNull();
  });

  // todo-later 666 (034 L10): a deleted clinic answers every request 403 organization_deleted - the session ends and the sign-in page can say why
  it('ends the session with the reason "deleted" when a request answers 403 organization_deleted', async () => {
    applySession('tok', 900, { broadcast: false });
    const expired = vi.fn<(event: Event) => void>();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    api.defaults.adapter = async (config: any) => {
      const error = fail(config, 403, 'This clinic account has been deleted.');
      error.response.data.error = { code: 'organization_deleted' };
      throw error;
    };
    await expect(api.get('/patients')).rejects.toMatchObject({ status: 403 });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(expiryReason()).toBe('deleted');
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  it('also ends the session when the refresh answers 403 (the same-site check)', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(fail({ url: '/auth/refresh' }, 403, 'Cross-site request'));
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    await expect(refreshAccessToken()).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  // Audit 2026-10-19 (A1-2): a deploy (no answer, 502/503/504) or a rate limit says nothing about the session — signing
  // every tab out there dropped unsaved work.
  describe('a refresh that gets no answer, a 5xx or a 429 keeps the session', () => {
    const noResponse = () => {
      const error: any = new Error('Network Error');
      error.isAxiosError = true;
      error.config = { url: '/auth/refresh' };
      error.request = {};
      return error;
    };
    let expired: Mock<(event: Event) => void>; // vitest 5: a bare vi.fn() is no longer assignable to an event listener
    let seenTokens: string[];

    beforeEach(() => {
      __resetConnectionForTests();
      expired = vi.fn<(event: Event) => void>();
      window.addEventListener(SESSION_EXPIRED_EVENT, expired);
      seenTokens = [];
      api.defaults.adapter = async (config: any) => {
        seenTokens.push(config.headers.get('Authorization') as string);
        throw fail(config, 401, 'Authentication required');
      };
    });
    afterEach(() => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
      __resetConnectionForTests();
    });

    it.each([
      ['no response', noResponse],
      ['503', () => fail({ url: '/auth/refresh' }, 503, 'Service Unavailable')],
      ['502', () => fail({ url: '/auth/refresh' }, 502, 'Bad Gateway')],
    ])('%s: no expiry event, the token is kept, the service is marked as restarting', async (_label, refreshError) => {
      applySession('old', 900, { broadcast: false });
      postSpy.mockRejectedValue(refreshError());
      await expect(api.get('/patients')).rejects.toMatchObject({ status: 503, message: t('errors.service_unavailable') });
      expect(expired).not.toHaveBeenCalled();
      expect(getConnectionSnapshot().service).toBe('restarting');
      // One refresh, one try of the request — no loop.
      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(seenTokens).toEqual(['Bearer old']);
      // The next request still carries the session's token.
      await expect(api.get('/users')).rejects.toBeTruthy();
      expect(seenTokens[1]).toBe('Bearer old');
    });

    it('429: no expiry event, the token is kept, and the request is retried once after the wait it was given', async () => {
      // #921: a throttled refresh used to fail the waiting page with the limiter's own sentence ("too many attempts"), which over a
      // table reads as "your password is being throttled". Now the request waits the window out, refreshes once more, and carries on.
      applySession('old', 900, { broadcast: false });
      const limited = fail({ url: '/auth/refresh' }, 429, 'The clinic session was checking in too often.');
      limited.response.headers = { 'retry-after': '1' };
      postSpy.mockRejectedValueOnce(limited);
      postSpy.mockResolvedValueOnce({ data: { data: { token: 'new', expires_in: 900 } } } as any);
      const answer = await api.get('/patients').catch((e) => e);
      expect(expired).not.toHaveBeenCalled();
      // Two refreshes: the one that was refused, and the one after the wait. The request itself was retried with the new token.
      expect(postSpy).toHaveBeenCalledTimes(2);
      expect(seenTokens).toEqual(['Bearer old', 'Bearer new']);
      expect(answer).toBeTruthy();
    });

    it('429 twice: the page lands on the connection banner, and nothing is retried a third time', async () => {
      // The guard against the obvious way to make the above worse: a throttle is not a reason to hammer the API. One retry, then the
      // banner - and the session is still kept, because a rate limit says nothing about it.
      applySession('old', 900, { broadcast: false });
      const limited = fail({ url: '/auth/refresh' }, 429, 'The clinic session was checking in too often.');
      limited.response.headers = { 'retry-after': '0' };
      postSpy.mockRejectedValue(limited);
      await expect(api.get('/patients')).rejects.toMatchObject({ status: 503, message: t('errors.service_unavailable') });
      expect(expired).not.toHaveBeenCalled();
      expect(getConnectionSnapshot().service).toBe('restarting');
      // Exactly two refreshes for that request: the refused one and the single retry.
      expect(postSpy).toHaveBeenCalledTimes(2);
      // A later request starts its own budget rather than inheriting the flag - and still does not loop.
      postSpy.mockClear();
      await expect(api.get('/users')).rejects.toBeTruthy();
      expect(postSpy).toHaveBeenCalledTimes(2);
    });

    it('a proactive refresh that fails during a deploy leaves the session alone too', async () => {
      applySession('old', 900, { broadcast: false });
      postSpy.mockRejectedValue(fail({ url: '/auth/refresh' }, 504, 'Gateway Timeout'));
      await expect(refreshAccessToken()).rejects.toBeTruthy();
      expect(expired).not.toHaveBeenCalled();
      postSpy.mockResolvedValue({ data: { data: { token: 'new', expires_in: 900 } } } as any);
      // Once the API is back, the same session refreshes as usual.
      await expect(refreshAccessToken()).resolves.toBe('new');
    });
  });

  it('never tries to refresh auth endpoints', async () => {
    api.defaults.adapter = async (config: any) => {
      throw fail(config, 401, 'Invalid email or password');
    };
    await expect(api.post('/auth/login', {})).rejects.toBeInstanceOf(ApiError);
    expect(postSpy).not.toHaveBeenCalled();
  });
});
