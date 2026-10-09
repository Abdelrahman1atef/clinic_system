import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD, sameSite } from '../setup/auth';
import { msg } from '../setup/i18n';

/** 026 (R6, D4, FR-005): losing access ends every session at once; the current access token is refused next request. */
describe('session revocation (R6, D4, FR-005)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('deactivating a user refuses their current access token on the next request', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const token = await loginAs(app, user.email);
    expect((await request(app).get('/api/v1/patients').set(bearer(token))).status).toBe(200);

    const update = await request(app).put(`/api/v1/users/${user.userId}`).set(bearer(await loginAs(app))).send({ status: 'inactive' });
    expect(update.status).toBe(200);

    const after = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(after.status).toBe(401);
    expect(after.body.message).toBe(msg('errors.session_revoked'));
  });

  it('an administrator setting a new password revokes every session of that user', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const tokenA = await loginAs(app, user.email);
    const tokenB = await loginAs(app, user.email);
    const ownerToken = await loginAs(app);
    const update = await request(app).put(`/api/v1/users/${user.userId}`).set(bearer(ownerToken)).send({ password: 'NewStrongPass1' });
    expect(update.status).toBe(200);
    expect((await request(app).get('/api/v1/patients').set(bearer(tokenA))).status).toBe(401);
    expect((await request(app).get('/api/v1/patients').set(bearer(tokenB))).status).toBe(401);
  });

  it('deleting a user revokes their sessions; other users are unaffected', async () => {
    const victim = await createUserWithRoles(app, ctx, ['doctor']);
    const bystander = await createUserWithRoles(app, ctx, ['receptionist']);
    const victimToken = await loginAs(app, victim.email);
    const bystanderToken = await loginAs(app, bystander.email);
    const ownerToken = await loginAs(app);
    await request(app).delete(`/api/v1/users/${victim.userId}`).set(bearer(ownerToken));
    expect((await request(app).get('/api/v1/patients').set(bearer(victimToken))).status).toBe(401);
    expect((await request(app).get('/api/v1/patients').set(bearer(bystanderToken))).status).toBe(200);
  });

  it('a password reset revokes every session (unchanged behaviour, now via the same revokeUser path)', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const token = await loginAs(app, user.email);
    // forgot-password + reset is exercised in tests/auth/reset.test.ts; here we only need revokeUser's own effect.
    const authService = await import('../../src/modules/auth/auth.service');
    await authService.revokeUser(user.userId);
    expect((await request(app).get('/api/v1/patients').set(bearer(token))).status).toBe(401);
  });

  it('refuses a JWT route with 503 when Redis is unreachable (fails closed)', async () => {
    const token = await loginAs(app);
    const spy = jest.spyOn(redis, 'get').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await request(app).get('/api/v1/users/me/preferences').set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body.message).toBe(msg('errors.service_unavailable'));
    spy.mockRestore();
  });

  it('refuses on a route guarded by requirePermission too', async () => {
    const token = await loginAs(app, ADMIN_EMAIL, ADMIN_PASSWORD);
    const spy = jest.spyOn(redis, 'get').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await request(app).get('/api/v1/users').set(bearer(token));
    expect(res.status).toBe(503);
    spy.mockRestore();
  });
});
