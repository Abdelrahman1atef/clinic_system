import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, sameSite, bearer, loginWithCookie, sessionCookieOf } from '../setup/auth';
import { msg } from '../setup/i18n';
import * as authRepository from '../../src/modules/auth/auth.repository';
import * as authService from '../../src/modules/auth/auth.service';
import { hashToken, IDLE_KEY, REFRESH_KEY, SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } from '../../src/modules/auth/auth.constants';

const refreshWith = (cookie: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());
const claimsOf = (token: string) => jwt.decode(token) as { aud?: string; iss?: string; ses?: string };
const cookieValue = (cookie: string) => cookie.split(';')[0].split('=')[1];

/**
 * Finish plan B2 (audit SEC-05 with decision D1, C2-10, C2-13): a clinic session ends after an hour without a real request and
 * after 12 hours whatever it does; the 15-minute token names its audience and issuer; the grace window never outlives a revocation.
 */
describe('clinic session limits (SEC-05 / D1) and token claims (C2-13)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('C2-13: the access token carries the audience, the issuer and a session id; a token without them is refused', async () => {
    const { token } = await loginWithCookie(app);
    const claims = claimsOf(token);
    expect(claims).toMatchObject({ aud: 'clinic', iss: 'clinic-api' });
    expect(typeof claims.ses).toBe('string');
    expect((await request(app).get('/api/v1/patients').set(bearer(token))).status).toBe(200);

    const bare = jwt.sign({ id: ctx.userId, email: 'x@test.clinic', organization_id: ctx.organizationId, branch_id: ctx.branchId, roles: ['owner'], iat_ms: Date.now() }, process.env.JWT_SECRET as string);
    expect((await request(app).get('/api/v1/patients').set(bearer(bare))).status).toBe(401);
    const wrongAudience = jwt.sign({ id: ctx.userId, organization_id: ctx.organizationId, iat_ms: Date.now() }, process.env.JWT_SECRET as string, { audience: 'platform', issuer: 'clinic-api' });
    expect((await request(app).get('/api/v1/patients').set(bearer(wrongAudience))).status).toBe(401);
  });

  const active = { 'X-User-Active': '1' };

  it('SEC-05: a request made on the person’s input renews the marker; a poll does not, and an idle session dies despite polls', async () => {
    const { token } = await loginWithCookie(app);
    const sid = claimsOf(token).ses as string;
    expect(await redis.ttl(IDLE_KEY(sid))).toBeGreaterThan(SESSION_IDLE_SECONDS - 60);

    await redis.expire(IDLE_KEY(sid), 30);
    // a poll (no header) is answered but does not extend the session
    expect((await request(app).get('/api/v1/patients').set(bearer(token))).status).toBe(200);
    expect(await redis.ttl(IDLE_KEY(sid))).toBeLessThanOrEqual(30);
    // a request with the person's input renews it
    expect((await request(app).get('/api/v1/patients').set(bearer(token)).set(active)).status).toBe(200);
    expect(await redis.ttl(IDLE_KEY(sid))).toBeGreaterThan(SESSION_IDLE_SECONDS - 60);

    await redis.del(IDLE_KEY(sid)); // an hour with only polls
    const idle = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(idle.status).toBe(401);
    expect(idle.body.message).toBe(msg('errors.session_idle'));
    expect((await request(app).get('/api/v1/patients').set(bearer(token)).set(active)).status).toBe(401); // input cannot revive an ended session
  });

  it('SEC-05: a refresh is not activity - it neither renews the idle marker nor revives an idle session', async () => {
    const { token, cookie } = await loginWithCookie(app);
    const sid = claimsOf(token).ses as string;
    await redis.expire(IDLE_KEY(sid), 40);
    const rotated = await refreshWith(cookie);
    expect(rotated.status).toBe(200);
    expect(claimsOf(rotated.body.data.token).ses).toBe(sid); // the same session
    expect(await redis.ttl(IDLE_KEY(sid))).toBeLessThanOrEqual(40);

    await redis.del(IDLE_KEY(sid));
    const refused = await refreshWith(sessionCookieOf(rotated));
    expect(refused.status).toBe(401);
    expect(refused.body.message).toBe(msg('errors.session_idle'));
    expect(refused.body.error).toMatchObject({ code: 'session_idle' }); // the app names the reason on the sign-in page
  });

  it('SEC-05: after 12 hours the session ends however active it was (session_expired)', async () => {
    const { token, cookie } = await loginWithCookie(app);
    const sid = claimsOf(token).ses as string;
    const key = REFRESH_KEY(hashToken(cookieValue(cookie)));
    const stored = JSON.parse((await redis.get(key)) as string);
    stored.started_ms = Date.now() - (SESSION_ABSOLUTE_SECONDS + 60) * 1000;
    await redis.set(key, JSON.stringify(stored), 'KEEPTTL');

    const refused = await refreshWith(cookie);
    expect(refused.status).toBe(401);
    expect(refused.body.message).toBe(msg('errors.session_expired'));
    expect(refused.body.error).toMatchObject({ code: 'session_expired' });
    expect(await redis.exists(IDLE_KEY(sid))).toBe(0);
    // the unspent cookie is still honest about why
    expect((await refreshWith(cookie)).body.message).toBe(msg('errors.session_expired'));
  });

  it('SEC-05: a rotated session keeps its first sign-in time (the cap cannot be pushed back by refreshing)', async () => {
    const { cookie } = await loginWithCookie(app);
    const first = JSON.parse((await redis.get(REFRESH_KEY(hashToken(cookieValue(cookie))))) as string);
    const rotated = await refreshWith(cookie);
    const next = JSON.parse((await redis.get(REFRESH_KEY(hashToken(cookieValue(sessionCookieOf(rotated)))))) as string);
    expect(next.started_ms).toBe(first.started_ms);
    expect(next.sid).toBe(first.sid);
  });

  it('logging out ends the idle marker', async () => {
    const { token, cookie } = await loginWithCookie(app);
    const sid = claimsOf(token).ses as string;
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).set(sameSite()).send({});
    expect(out.status).toBe(200);
    expect(await redis.exists(IDLE_KEY(sid))).toBe(0);
  });

  it('C2-10: the grace window does not answer a session revoked after the rotation', async () => {
    const { cookie } = await loginWithCookie(app);
    expect((await refreshWith(cookie)).status).toBe(200); // rotates; `cookie` is now in grace
    await new Promise((resolve) => setTimeout(resolve, 5));
    await authService.revokeUser(ctx.userId); // e.g. a factor reset, a password change or a deactivation
    const second = await refreshWith(cookie);
    expect(second.status).toBe(401);
    expect(second.body.message).toBe(msg('errors.session_revoked'));
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBe(0);
  });
});
