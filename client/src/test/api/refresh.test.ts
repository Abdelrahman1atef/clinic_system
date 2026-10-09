import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import axios from 'axios';
import api, { ApiError, SESSION_EXPIRED_EVENT, applySession, clearSession, setTokenGetter } from '../../api/client';

/**
 * 026 (R4): the silent refresh goes through the `clinic_rt` cookie (no body token), the access token lives in
 * memory, and a failed refresh clears the session and announces it. (Cross-tab reuse, Web Locks fallback and the
 * monotonic expiry clock are covered in depth by `session.test.ts`.)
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

  it('clears the session and dispatches the expiry event when the refresh fails', async () => {
    applySession('old', 900, { broadcast: false });
    postSpy.mockRejectedValue(new Error('401'));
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

  it('never tries to refresh auth endpoints', async () => {
    api.defaults.adapter = async (config: any) => {
      throw fail(config, 401, 'Invalid email or password');
    };
    await expect(api.post('/auth/login', {})).rejects.toBeInstanceOf(ApiError);
    expect(postSpy).not.toHaveBeenCalled();
  });
});
