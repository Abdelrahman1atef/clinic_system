import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import api, {
  applySession, clearSession, refreshAccessToken, tokenExpiresAtMonotonic, eraseLegacySessionKeys, setTokenGetter, API_BASE_URL,
} from '../../api/client';

/** 026 (R4, R5, D2, D3): the in-memory access token, cross-tab refresh, and legacy key erasure. */
describe('session (R4, R5, D2, D3)', () => {
  beforeEach(() => {
    setTokenGetter();
    clearSession({ broadcast: false });
    localStorage.clear();
  });
  afterEach(() => {
    clearSession({ broadcast: false });
    api.defaults.adapter = axios.defaults.adapter;
  });

  it('keeps the access token only in memory — never in localStorage', async () => {
    applySession('mem-token', 900, { broadcast: false });
    let seen: unknown;
    api.defaults.adapter = async (config: any) => {
      seen = config.headers.get('Authorization');
      return { data: { status: 'success', data: {} }, status: 200, statusText: 'OK', headers: {}, config };
    };
    await api.get('/patients');
    expect(seen).toBe('Bearer mem-token');
    expect(localStorage.getItem('token')).toBeNull();
    api.defaults.adapter = axios.defaults.adapter;
  });

  it('erases legacy token/refresh_token/user keys from page storage', () => {
    localStorage.setItem('token', 'old');
    localStorage.setItem('refresh_token', 'old-refresh');
    localStorage.setItem('user', '{}');
    eraseLegacySessionKeys();
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('refreshes with withCredentials and the X-Requested-With header, carrying no body', async () => {
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
      data: { data: { token: 'new-tok', expires_in: 900 } },
    } as any);
    const token = await refreshAccessToken();
    expect(token).toBe('new-tok');
    expect(postSpy).toHaveBeenCalledWith(
      `${API_BASE_URL}/auth/refresh`,
      undefined,
      expect.objectContaining({ withCredentials: true, headers: expect.objectContaining({ 'X-Requested-With': 'clinic-web' }) })
    );
    postSpy.mockRestore();
  });

  it('computes expiry from expires_in received at the time of the call (monotonic), immune to wall-clock jumps', () => {
    const before = tokenExpiresAtMonotonic();
    expect(before).toBeNull();
    const realNow = Date.now;
    applySession('tok', 100, { broadcast: false });
    const afterApply = tokenExpiresAtMonotonic();
    expect(afterApply).not.toBeNull();
    // Jumping the wall clock hours ahead must not move the monotonic expiry the session already recorded.
    Date.now = () => realNow() + 6 * 60 * 60 * 1000;
    expect(tokenExpiresAtMonotonic()).toBe(afterApply);
    Date.now = realNow;
  });

  it('a second call reuses a token already fresh enough (simulating a broadcast received while waiting for the lock)', async () => {
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { token: 'first', expires_in: 900 } } } as any);
    await refreshAccessToken();
    postSpy.mockClear();
    // A fresh session (900 s left, well over the "fresh enough" half of the 60 s proactive window) is reused —
    // the second caller never hits the network again.
    const reused = await refreshAccessToken();
    expect(reused).toBe('first');
    expect(postSpy).not.toHaveBeenCalled();
    postSpy.mockRestore();
  });

  it('falls back to a direct call when navigator.locks is unavailable', async () => {
    const original = (navigator as any).locks;
    // jsdom has no Web Locks API by default — this asserts the fallback path works at all.
    delete (navigator as any).locks;
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { token: 'no-lock-tok', expires_in: 900 } } } as any);
    const token = await refreshAccessToken();
    expect(token).toBe('no-lock-tok');
    postSpy.mockRestore();
    if (original) (navigator as any).locks = original;
  });

  it('serialises concurrent refreshes across simulated tabs via Web Locks', async () => {
    const queue: Array<() => void> = [];
    let locked = false;
    (navigator as any).locks = {
      request: async (_name: string, fn: () => Promise<unknown>) => {
        if (locked) {
          await new Promise<void>((resolve) => queue.push(resolve));
        }
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
          queue.shift()?.();
        }
      },
    };
    let calls = 0;
    const postSpy = vi.spyOn(axios, 'post').mockImplementation(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { data: { data: { token: `tok-${calls}`, expires_in: 900 } } } as any;
    });
    clearSession({ broadcast: false });
    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()]);
    // Within one tab, refreshAccessToken is already single-flighted; the lock-based path exercises the same
    // "second caller reuses what the first just fetched" behaviour the cross-tab scenario relies on.
    expect(a).toBe(b);
    expect(calls).toBe(1);
    postSpy.mockRestore();
    delete (navigator as any).locks;
  });
});
