import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD, sameSite, sessionCookieOf } from '../setup/auth';
import { msg } from '../setup/i18n';
import { AppError } from '../../src/shared/errors';

const login = () => request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

/** 026 (R1, D2): the cookie's shape and the session payload's contents. */
describe('cookie session (R1, D2)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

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

/** 027 T015: the cookie helpers take a target; the platform realm gets its own name and path, nothing else changes. */
describe('cookie helpers with a target (027)', () => {
  const { setSessionCookie, clearSessionCookie, PLATFORM_COOKIE, SESSION_COOKIE_NAME } = jest.requireActual('../../src/shared/cookies');
  const fakeRes = () => {
    const headers: string[] = [];
    return { headers, append: (_n: string, v: string) => headers.push(v) } as unknown as import('express').Response & { headers: string[] };
  };

  it('keeps the clinic defaults', () => {
    const res = fakeRes();
    setSessionCookie(res, 'tok', { maxAgeSeconds: 3600 });
    expect(res.headers[0]).toContain(`${SESSION_COOKIE_NAME}=tok`);
    expect(res.headers[0]).toContain('Path=/api/v1/auth');
    expect(res.headers[0]).toContain('HttpOnly');
    expect(res.headers[0]).toContain('SameSite=Strict');
    // #470: the lifetime is the caller's, and it is the one written - not a default substituted here.
    expect(res.headers[0]).toContain('Max-Age=3600');
  });

  it('refuses a target with no lifetime, rather than writing a cookie without one', () => {
    // The type makes the lifetime required, so this shape only arrives through a cast or a hand-built object. It must fail
    // as the refusal (#470), not as a TypeError from destructuring `undefined`.
    const res = fakeRes();
    expect(() => setSessionCookie(res, 'tok', {} as never)).toThrow(AppError);
    expect(() => setSessionCookie(res, 'tok', undefined as never)).toThrow(AppError);
    expect(res.headers).toHaveLength(0);
  });

  it('sets the platform cookie host-only on its own path with its own lifetime', () => {
    const res = fakeRes();
    setSessionCookie(res, 'tok', { ...PLATFORM_COOKIE, maxAgeSeconds: 28800 });
    expect(res.headers[0]).toContain('clinic_prt=tok');
    expect(res.headers[0]).toContain('Path=/api/v1/platform/auth');
    expect(res.headers[0]).toContain('Max-Age=28800');
    expect(res.headers[0]).not.toMatch(/Domain=/i);
  });

  it('clears the platform cookie on its own path', () => {
    const res = fakeRes();
    clearSessionCookie(res, PLATFORM_COOKIE);
    expect(res.headers[0]).toContain('clinic_prt=;');
    expect(res.headers[0]).toContain('Path=/api/v1/platform/auth');
    expect(res.headers[0]).toContain('Max-Age=0');
  });
});

// Last, and outside every block: they share one client (#620).
afterAll(disconnectDb);
