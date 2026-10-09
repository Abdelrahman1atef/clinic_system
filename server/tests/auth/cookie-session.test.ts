import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD, sameSite, sessionCookieOf } from '../setup/auth';
import { msg } from '../setup/i18n';

const login = () => request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

/** 026 (R1, D2): the cookie's shape and the session payload's contents. */
describe('cookie session (R1, D2)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('sets clinic_rt as HttpOnly; SameSite=Strict; scoped to /api/v1/auth; with Max-Age', async () => {
    const res = await login();
    const raw = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(raw).toMatch(/^clinic_rt=/);
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/SameSite=Strict/);
    expect(raw).toMatch(/Path=\/api\/v1\/auth/);
    expect(raw).toMatch(/Max-Age=\d+/);
    // COOKIE_SECURE=false under test (http://localhost) — Secure must be absent here.
    expect(raw).not.toMatch(/Secure/);
  });

  it('refreshing from the cookie with the cross-site headers returns the session payload including support', async () => {
    const cookie = sessionCookieOf(await login());
    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('support');
    expect(res.body.data.user.id).toBe(ctx.userId);
  });

  it('refuses refresh without Origin/X-Requested-With with 403 cross_site_request', async () => {
    const cookie = sessionCookieOf(await login());
    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.cross_site_request'));
  });

  it('logout clears the cookie', async () => {
    const cookie = sessionCookieOf(await login());
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).set(sameSite()).send({});
    expect(res.status).toBe(200);
    const cleared = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(cleared).toMatch(/^clinic_rt=;/);
    expect(cleared).toMatch(/Max-Age=0/);
  });

  it('logout "all" revokes every session', async () => {
    const a = sessionCookieOf(await login());
    const b = sessionCookieOf(await login());
    await request(app).post('/api/v1/auth/logout').set('Cookie', a).set(sameSite()).send({ all: true });
    const stillB = await request(app).post('/api/v1/auth/refresh').set('Cookie', b).set(sameSite());
    expect(stillB.status).toBe(401);
  });

  it('logout without a cookie still answers 200 (idempotent)', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set(sameSite()).send({});
    expect(res.status).toBe(200);
  });
});
