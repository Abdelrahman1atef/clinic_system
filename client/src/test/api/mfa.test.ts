import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import api from '../../api/client';
import * as mfaApi from '../../api/mfa';

/**
 * #98: the set-up screen called `POST /auth/factor/setup` twice in a development build, because React StrictMode mounts the
 * screen, cleans up and mounts it again - and the first request was already in flight when the cleanup ran. Each call minted a
 * secret. The screen now shares one request between the two mounts.
 */
describe('the factor set-up request (#98)', () => {
  let calls: number;

  beforeEach(() => {
    calls = 0;
    api.defaults.adapter = async (config: any) => {
      calls += 1;
      return {
        data: { status: 'success', data: { secret: `SECRET${calls}`, otpauth_uri: `otpauth://totp/Clinic:${calls}` } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
  });

  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
  });

  it('sends one request when the screen asks twice at the same moment', async () => {
    const [first, second] = await Promise.all([mfaApi.startSetup(), mfaApi.startSetup()]);
    expect(calls).toBe(1);
    expect(first).toEqual(second);
    expect(first.secret).toBe('SECRET1');
  });

  it('still asks again once the first request has settled, so a retry is a retry', async () => {
    await mfaApi.startSetup();
    await mfaApi.startSetup();
    expect(calls).toBe(2);
  });

  it('keys the challenge form by its token, so another sign-in is not served this one', async () => {
    await Promise.all([mfaApi.startSetupFromChallenge('token-a'), mfaApi.startSetupFromChallenge('token-a')]);
    expect(calls).toBe(1);
    await mfaApi.startSetupFromChallenge('token-b');
    expect(calls).toBe(2);
  });

  it('does not share the session form with the challenge form', async () => {
    await Promise.all([mfaApi.startSetup(), mfaApi.startSetupFromChallenge('token-a')]);
    expect(calls).toBe(2);
  });
});
