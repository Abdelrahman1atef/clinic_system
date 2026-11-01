import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, asOrg, loginWithCookie, bearer, sameSite, sessionCookieOf, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import * as mfaService from '../../src/modules/mfa/mfa.service';
import * as authService from '../../src/modules/auth/auth.service';
import * as identityService from '../../src/modules/identity/identity.service';
import { LOGIN_FAIL_KEY } from '../../src/modules/auth/auth.constants';

/**
 * Finish plan B2 (audit C2-06, C2-12, C2-14): the current-password check counts before it checks, a support route answers
 * an ordinary token with a refusal (not a database error), and a cleared second factor ends the member's sessions.
 */
describe('auth hardening (C2-06, C2-12, C2-14)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  beforeEach(async () => {
    await redis.flushdb();
  });
  afterAll(disconnectDb);

  it('C2-06: a parallel burst of current-password guesses checks at most the lock-out number of passwords', async () => {
    const staff = await createUserWithRoles(app, ctx, ['doctor']);
    const attempt = () =>
      request(app).post('/api/v1/auth/change-password').set(bearer(staff.token)).send({ current_password: 'Wrong-Pass1', new_password: 'Brand-New-Pass9!' });
    const answers = (await Promise.all(Array.from({ length: 20 }, attempt))).map((r) => r.status);
    expect(answers.filter((s) => s === 400).length).toBeLessThanOrEqual(env.LOGIN_MAX_FAILURES);
    expect(answers.filter((s) => s === 400).length + answers.filter((s) => s === 423).length).toBe(20);
    // locked now - the right current password too
    const locked = await request(app).post('/api/v1/auth/change-password').set(bearer(staff.token)).send({ current_password: ADMIN_PASSWORD, new_password: 'Brand-New-Pass9!' });
    expect(locked.status).toBe(423);
  });

  it('C2-06: a right current password gives its slot back', async () => {
    const staff = await createUserWithRoles(app, ctx, ['doctor']);
    const wrong = () => request(app).post('/api/v1/auth/change-password').set(bearer(staff.token)).send({ current_password: 'Wrong-Pass1', new_password: 'Brand-New-Pass9!' });
    for (let i = 0; i < env.LOGIN_MAX_FAILURES - 1; i += 1) expect((await wrong()).status).toBe(400);
    expect(await redis.get(LOGIN_FAIL_KEY(staff.userId))).toBe(String(env.LOGIN_MAX_FAILURES - 1));
    const identity = await identityService.findById(staff.userId);
    await authService.assertCurrentPassword(identity as NonNullable<typeof identity>, ADMIN_PASSWORD);
    // the right password took a slot and gave it back: the counter is where the failures left it
    expect(await redis.get(LOGIN_FAIL_KEY(staff.userId))).toBe(String(env.LOGIN_MAX_FAILURES - 1));
  });

  it('C2-12: an ordinary token on POST /auth/support-session/end is refused (403), not a 500', async () => {
    const { token } = await loginWithCookie(app);
    const res = await request(app).post('/api/v1/auth/support-session/end').set(bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.support_session_required'));
  });

  it('C2-14: clearing a member’s second factor ends their sessions', async () => {
    const staff = await createUserWithRoles(app, ctx, ['doctor']);
    const login = await request(app).post('/api/v1/auth/login').send({ email: staff.email, password: ADMIN_PASSWORD });
    expect(login.status).toBe(200);
    const cookie = sessionCookieOf(login);
    expect((await request(app).get('/api/v1/patients').set(bearer(login.body.data.token))).status).toBe(200);

    await asOrg(ctx.organizationId, () => mfaService.reset(staff.userId, ctx.organizationId, { id: ctx.userId }, { ip_address: '127.0.0.1', user_agent: 'jest' }));

    const after = await request(app).get('/api/v1/patients').set(bearer(login.body.data.token));
    expect(after.status).toBe(401);
    expect(after.body.message).toBe(msg('errors.session_revoked'));
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite())).status).toBe(401);
  });
});
