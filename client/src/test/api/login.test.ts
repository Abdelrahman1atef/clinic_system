import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import api, { setTokenGetter } from '../../api/client';
import { login } from '../../api/auth';

/**
 * #467: *keep me signed in* must reach the API as a JSON boolean. `Login.test.tsx` holds the page's half, the argument it
 * passes to `login`; this holds the other half, the body `login` posts. It is read as axios serialised it, so a value that
 * became text (`"on"` from a raw checkbox, `"true"` from a coercion) or was left out is seen as the server would see it.
 */
describe('login - the body that is posted (#467)', () => {
  let sent: { url?: string; body: Record<string, unknown> }[];

  beforeEach(() => {
    sent = [];
    setTokenGetter(() => null);
    api.defaults.adapter = async (config) => {
      sent.push({ url: config.url, body: JSON.parse(config.data as string) });
      // The clinic choice opens no session, so nothing but the request is exercised.
      return { data: { choose: [] }, status: 200, statusText: 'OK', headers: {}, config };
    };
  });
  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
    setTokenGetter();
  });

  it.each([true, false])('sends remember_me as the boolean %s', async (remember) => {
    await login('a@b.test', 'Password123', remember);
    // 064: the body carries the identifier (a sign-in name, or an address).
    expect(sent).toEqual([{ url: '/auth/login', body: { identifier: 'a@b.test', password: 'Password123', remember_me: remember } }]);
  });

  it('sends false, not a missing field, when the caller says nothing', async () => {
    await login('a@b.test', 'Password123');
    expect(sent[0].body).toHaveProperty('remember_me', false);
  });
});
