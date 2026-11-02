import { describe, it, expect, afterEach } from 'vitest';
import axios from 'axios';
import { publicApi } from '../../api/client';
import { invitationInfo } from '../../api/public';

/** Finish plan D2 (audit SEC-06, C3-02): the invitation token goes in the query string, never in the path (the access log keeps a path). */
describe('invitationInfo', () => {
  afterEach(() => {
    publicApi.defaults.adapter = axios.defaults.adapter;
  });

  it('asks GET /invitations with the token as a query parameter', async () => {
    let seen: { url?: string; params?: Record<string, string> } = {};
    publicApi.defaults.adapter = async (config) => {
      seen = { url: config.url, params: config.params as Record<string, string> };
      return { data: { status: 'success', data: { organization: { name: 'Clinic', name_ar: null }, existing_account: false } }, status: 200, statusText: 'OK', headers: {}, config };
    };
    await invitationInfo('tok/with+odd chars==');
    expect(seen.url).toBe('/invitations');
    expect(seen.params).toEqual({ token: 'tok/with+odd chars==' });
  });
});
