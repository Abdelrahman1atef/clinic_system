import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { msg } from '../setup/i18n';
import * as authRepository from '../../src/modules/auth/auth.repository';

const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });

/** Spec §6 Authentication Flow (US1): access + refresh pair, rotation, revocation. */
describe('sessions: login / refresh / logout', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('returns a 15-minute access token and a stored refresh token on login', async () => {
    const res = await login();
    expect(res.status).toBe(200);
    const { token, refresh_token, expires_in } = res.body.data;
    expect(expires_in).toBe(900);
    expect(typeof refresh_token).toBe('string');
    expect(refresh_token.length).toBeGreaterThanOrEqual(64);
    const decoded = jwt.decode(token) as { exp: number; iat: number; roles: string[] };
    expect(decoded.exp - decoded.iat).toBe(900);
    expect(decoded.roles).toEqual(['owner']);
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBeGreaterThanOrEqual(1);
  });

  it('rotates the refresh token and rejects the previous one', async () => {
    const first = (await login()).body.data.refresh_token as string;
    const refreshed = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: first });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.message).toBe(msg('messages.token_refreshed'));
    expect(refreshed.body.data.refresh_token).not.toBe(first);
    expect(typeof refreshed.body.data.token).toBe('string');

    const reuse = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: first });
    expect(reuse.status).toBe(401);
    expect(reuse.body).toEqual({ status: 'error', message: msg('errors.invalid_refresh_token') });

    // the rotated token keeps working and the new access token is accepted by the API
    const again = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: refreshed.body.data.refresh_token });
    expect(again.status).toBe(200);
    expect((await request(app).get('/api/v1/patients').set(bearer(again.body.data.token))).status).toBe(200);
  });

  it('rejects unknown refresh tokens and validates the body', async () => {
    expect((await request(app).post('/api/v1/auth/refresh').send({ refresh_token: 'nope' })).status).toBe(401);
    const missing = await request(app).post('/api/v1/auth/refresh').send({});
    expect(missing.status).toBe(400);
    expect((missing.body.error as { field: string }[]).map((e) => e.field)).toEqual(['refresh_token']);
  });

  it('logout revokes one token; logout all revokes every session of the user', async () => {
    const a = (await login()).body.data;
    const b = (await login()).body.data;
    const out = await request(app).post('/api/v1/auth/logout').set(bearer(a.token)).send({ refresh_token: a.refresh_token });
    expect(out.status).toBe(200);
    expect(out.body.message).toBe(msg('messages.logout_success'));
    expect((await request(app).post('/api/v1/auth/refresh').send({ refresh_token: a.refresh_token })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refresh_token: b.refresh_token })).status).toBe(200);

    const c = (await login()).body.data;
    const d = (await login()).body.data;
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBeGreaterThanOrEqual(2);
    await request(app).post('/api/v1/auth/logout').set(bearer(c.token)).send({ all: true });
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBe(0);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refresh_token: d.refresh_token })).status).toBe(401);

    // idempotent without a token
    expect((await request(app).post('/api/v1/auth/logout').set(bearer(c.token)).send({})).status).toBe(200);
  });

  it('refuses to refresh a session whose user was deactivated', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const pair = (await login(user.email)).body.data;
    await prisma.user.update({ where: { id: user.userId }, data: { status: 'inactive' } });
    const res = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: pair.refresh_token });
    expect(res.status).toBe(401);
  });
});
