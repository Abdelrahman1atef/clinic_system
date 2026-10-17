import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import axios from 'axios';
import api, { SUPPORT_SESSION_ENDED_EVENT, SESSION_EXPIRED_EVENT, applySession, clearSession, enterSupportMode, inSupportMode, setTokenGetter } from '../../api/client';

/**
 * 028 T080 (MVP v1.23 section 25 P47, P48): a support tab holds its token in memory only - nothing to refresh from, nobody else to
 * tell - and a 401 that says the session ended raises the event the "session ended" screen listens to.
 */
const fail = (config: any, status: number, body: unknown) => {
  const error: any = new Error('request failed');
  error.config = config;
  error.isAxiosError = true;
  error.response = { status, data: body, headers: {}, config };
  return error;
};

describe('support mode', () => {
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

  it('sends the support token and switches the tab to support mode', async () => {
    enterSupportMode('support-token', 600);
    expect(inSupportMode()).toBe(true);
    let seen = '';
    api.defaults.adapter = async (config: any) => {
      seen = config.headers.get('Authorization') as string;
      return { data: { status: 'success', data: {} }, status: 200, statusText: 'OK', headers: {}, config };
    };
    await api.get('/patients');
    expect(seen).toBe('Bearer support-token');
  });

  it('never refreshes: a 401 is the end of the session and says so', async () => {
    enterSupportMode('support-token', 600);
    const ended = vi.fn();
    const expired = vi.fn();
    window.addEventListener(SUPPORT_SESSION_ENDED_EVENT, ended);
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    api.defaults.adapter = async (config: any) => {
      throw fail(config, 401, { status: 'error', message: 'The support session has ended', error: { code: 'support_session_ended' } });
    };
    await expect(api.get('/patients')).rejects.toMatchObject({ status: 401 });
    expect(postSpy).not.toHaveBeenCalled();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(expired).not.toHaveBeenCalled();
    window.removeEventListener(SUPPORT_SESSION_ENDED_EVENT, ended);
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  it('does not broadcast its token to the operator\'s other tabs', () => {
    const post = vi.fn();
    const original = globalThis.BroadcastChannel;
    // @ts-expect-error - a minimal stand-in for the channel
    globalThis.BroadcastChannel = class { postMessage = post; close() {} onmessage = null; };
    enterSupportMode('support-token', 600);
    clearSession();
    expect(post).not.toHaveBeenCalled();
    globalThis.BroadcastChannel = original;
  });

  it('leaves support mode when the session is cleared', () => {
    enterSupportMode('support-token', 600);
    clearSession();
    expect(inSupportMode()).toBe(false);
    applySession('ordinary', 900, { broadcast: false });
    expect(inSupportMode()).toBe(false);
  });
});
