import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { isAllowedPreference } from '../../src/modules/user/user.constants';
import { SUPPORT_SESSION_DENY_LIST } from '../../src/config/support-session';

/** 030 (MVP v1.25 §6 rule 9, §3 T3): the Light / Dark / System choice is an ordinary typed interface preference. */
describe('theme preference', () => {
  let ctx: SeededContext;
  let token: string;
  const URL = '/api/v1/users/me/preferences';

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('allows exactly light, dark and system', () => {
    for (const value of ['light', 'dark', 'system']) expect(isAllowedPreference('theme', value)).toBe(true);
    for (const value of ['Dark', 'auto', '', true, ['dark'], null]) expect(isAllowedPreference('theme', value)).toBe(false);
  });

  it('stores the choice and returns it', async () => {
    const res = await request(app).patch(URL).set(bearer(token)).send({ theme: 'dark' });
    expect(res.status).toBe(200);
    expect(res.body.data.theme).toBe('dark');
    expect((await request(app).get(URL).set(bearer(token))).body.data.theme).toBe('dark');
  });

  it('refuses any other value with one field error', async () => {
    const res = await request(app).patch(URL).set(bearer(token)).send({ theme: 'purple' });
    expect(res.status).toBe(400);
    expect(res.body.error.map((e: { field: string }) => e.field)).toEqual(['theme']);
  });

  it('records the change in the audit log', async () => {
    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-theme-030/1.0').send({ theme: 'light' });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.userId, user_agent: 'jest-theme-030/1.0' });
    expect(entry.changes).toEqual({ 'preferences.theme': { before: 'dark', after: 'light' } });
  });

  it('travels with the login payload so another browser opens in the same theme', async () => {
    await request(app).patch(URL).set(bearer(token)).send({ theme: 'system' });
    const login = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.body.data.user.preferences).toMatchObject({ theme: 'system' });
  });

  it('is never written during a support session (deny list covers the preferences route)', () => {
    const denied = SUPPORT_SESSION_DENY_LIST.some((rule) => (rule.methods === null || rule.methods.includes('PATCH')) && rule.pattern.test('/users/me/preferences'));
    expect(denied).toBe(true);
  });
});
