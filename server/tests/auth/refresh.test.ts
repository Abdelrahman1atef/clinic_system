import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import {
  seedOrgBranchAdmin, createUserWithRoles, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD, sameSite, sessionCookieOf, loginWithCookie,
} from '../setup/auth';
import { msg } from '../setup/i18n';
import * as authRepository from '../../src/modules/auth/auth.repository';

const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
const refreshWith = (cookie: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());

/** Spec §6 Authentication Flow (US1, 026): access token + cookie refresh token, rotation, revocation. */
describe('sessions: login / refresh / logout', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('returns a 15-minute access token and sets the session cookie on login, with no refresh token in the body', async () => {
    const res = await login();
    expect(res.status).toBe(200);
    const { token, expires_in, refresh_token } = res.body.data;
    expect(expires_in).toBe(900);
    expect(refresh_token).toBeUndefined();
    const cookie = sessionCookieOf(res);
    expect(cookie.split('=')[1].length).toBeGreaterThanOrEqual(64);
    const decoded = jwt.decode(token) as { exp: number; iat: number; roles: string[]; iat_ms: number };
    expect(decoded.exp - decoded.iat).toBe(900);
    expect(decoded.roles).toEqual(['owner']);
    expect(typeof decoded.iat_ms).toBe('number');
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBeGreaterThanOrEqual(1);
  });

  it('rotates the refresh token on each refresh (grace/reuse behaviour: tests/auth/rotation-grace.test.ts)', async () => {
    const first = sessionCookieOf(await login());
    const refreshed = await refreshWith(first);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.message).toBe(msg('messages.token_refreshed'));
    expect(refreshed.body.data.refresh_token).toBeUndefined();
    const second = sessionCookieOf(refreshed);
    expect(second).not.toBe(first);
    expect(typeof refreshed.body.data.token).toBe('string');

    // the rotated cookie keeps working and the new access token is accepted by the API
    const again = await refreshWith(second);
    expect(again.status).toBe(200);
    expect((await request(app).get('/api/v1/patients').set(bearer(again.body.data.token))).status).toBe(200);
  });

  it('rejects an unknown refresh cookie and a missing one', async () => {
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', 'clinic_rt=nope').set(sameSite())).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').set(sameSite())).status).toBe(401);
  });

  it('refuses refresh and logout without the cross-site headers (026 R2)', async () => {
    const cookie = sessionCookieOf(await login());
    const noOrigin = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-Requested-With', 'clinic-web');
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.message).toBe(msg('errors.cross_site_request'));
    const noHeader = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set('Origin', 'http://localhost:5173');
    expect(noHeader.status).toBe(403);
    const wrongOrigin = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set('Origin', 'https://evil.example').set('X-Requested-With', 'clinic-web');
    expect(wrongOrigin.status).toBe(403);
  });

  it('logout revokes one session; logout all revokes every session of the user', async () => {
    const a = await loginWithCookie(app);
    const b = await loginWithCookie(app);
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', a.cookie).set(sameSite()).send({});
    expect(out.status).toBe(200);
    expect(out.body.message).toBe(msg('messages.logout_success'));
    expect((await refreshWith(a.cookie)).status).toBe(401);
    expect((await refreshWith(b.cookie)).status).toBe(200);

    const c = await loginWithCookie(app);
    const d = await loginWithCookie(app);
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBeGreaterThanOrEqual(2);
    await request(app).post('/api/v1/auth/logout').set('Cookie', c.cookie).set(sameSite()).send({ all: true });
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBe(0);
    expect((await refreshWith(d.cookie)).status).toBe(401);

    // idempotent without a cookie
    expect((await request(app).post('/api/v1/auth/logout').set(sameSite()).send({})).status).toBe(200);
  });

  it('refuses to refresh a session whose user was deactivated', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const cookie = sessionCookieOf(await login(user.email));
    await prisma.user.update({ where: { id: user.userId }, data: { status: 'inactive' } });
    const res = await refreshWith(cookie);
    expect(res.status).toBe(401);
  });
});
