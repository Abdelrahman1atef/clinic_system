import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, sessionCookieOf, sameSite, ADMIN_EMAIL, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { enrolFactor, freshCode } from '../setup/mfa';
import { issueChallenge } from '../../src/shared/challenge';
import {
  hashToken, IDLE_KEY, REFRESH_KEY, REFRESH_TOKEN_TTL_SECONDS, REMEMBERED_ABSOLUTE_SECONDS, REMEMBERED_IDLE_SECONDS, SESSION_ABSOLUTE_SECONDS,
  SESSION_IDLE_SECONDS,
} from '../../src/modules/auth/auth.constants';

const DAY = 24 * 60 * 60;

const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
};

/**
 * Every `Set-Cookie` header that names the session cookie, whatever its attributes. A test that only reads `Max-Age` cannot
 * tell "no session cookie" from "a session cookie with no expiry", and both are what a refusal must never send.
 */
const sessionCookies = (res: { headers: Record<string, unknown> }): string[] => setCookies(res).filter((cookie) => cookie.startsWith('clinic_rt='));

/** `Max-Age` of the session cookie the response sets - what the browser is told the session lasts. */
const maxAgeOf = (res: { headers: Record<string, unknown> }): number | null => {
  const found = sessionCookies(res).map((cookie) => /Max-Age=(\d+)/.exec(cookie)).find(Boolean);
  return found ? Number(found[1]) : null;
};
const cookieValue = (cookie: string) => cookie.split(';')[0].split('=')[1];
const sidOf = (token: string) => (jwt.decode(token) as { ses: string }).ses;
const signIn = (body: Record<string, unknown> = {}) => request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, ...body });

/**
 * *Keep me signed in*: the box is a preference for how long this device's session lives (12 h idle and 30 days absolute against
 * today's 1 h and 12 h, the absolute cap counted from the first sign-in), never a way past the second factor. The refresh cookie
 * carries the session's remaining absolute lifetime, not a fresh window from every rotation.
 */
describe('remember me', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('an unticked sign-in keeps today’s session: an hour idle, twelve hours absolute, and a cookie that dies with it', async () => {
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(sessionCookies(res)).toHaveLength(1);
    expect(await redis.ttl(IDLE_KEY(sidOf(res.body.data.token)))).toBeLessThanOrEqual(SESSION_IDLE_SECONDS);
    // The cookie no longer claims the 7-day refresh TTL: it carries the session's remaining absolute lifetime, 12 hours here.
    expect(maxAgeOf(res)).toBeGreaterThan(SESSION_ABSOLUTE_SECONDS - 60);
    expect(maxAgeOf(res)).toBeLessThanOrEqual(SESSION_ABSOLUTE_SECONDS);
    expect(maxAgeOf(res)).toBeLessThan(REFRESH_TOKEN_TTL_SECONDS);
  });

  it('an unticked session eleven hours in rotates to a cookie that dies in one', async () => {
    const cookie = sessionCookieOf(await signIn());
    const hash = hashToken(cookieValue(cookie));
    const record = JSON.parse((await redis.get(REFRESH_KEY(hash))) as string);
    record.started_ms = Date.now() - 11 * 60 * 60 * 1000;
    await redis.set(REFRESH_KEY(hash), JSON.stringify(record), 'EX', REFRESH_TOKEN_TTL_SECONDS);

    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());
    expect(rotated.status).toBe(200);
    expect(maxAgeOf(rotated)).toBeGreaterThan(0);
    expect(maxAgeOf(rotated)).toBeLessThanOrEqual(60 * 60 + 60);
    // The record keeps today's refresh TTL for an ordinary session - this change did not touch it.
    const fresh = hashToken(cookieValue(sessionCookieOf(rotated)));
    expect(await redis.ttl(REFRESH_KEY(fresh))).toBeGreaterThan(REFRESH_TOKEN_TTL_SECONDS - 60);
  });

  it('a ticked sign-in lives thirty days and twelve hours idle, and the cookie says so', async () => {
    const res = await signIn({ remember_me: true });
    expect(res.status).toBe(200);
    expect(sessionCookies(res)).toHaveLength(1);
    expect(maxAgeOf(res)).toBeGreaterThan(REMEMBERED_ABSOLUTE_SECONDS - 60);
    expect(maxAgeOf(res)).toBeLessThanOrEqual(REMEMBERED_ABSOLUTE_SECONDS);
    expect(await redis.ttl(IDLE_KEY(sidOf(res.body.data.token)))).toBeGreaterThan(REMEMBERED_IDLE_SECONDS - 60);
  });

  it('a remembered session twenty days in rotates to a cookie that dies in ten, not thirty', async () => {
    const cookie = sessionCookieOf(await signIn({ remember_me: true }));
    // Move the session's first sign-in twenty days back, which is what a three-week-old browser would look like.
    const hash = hashToken(cookieValue(cookie));
    const record = JSON.parse((await redis.get(REFRESH_KEY(hash))) as string);
    record.started_ms = Date.now() - 20 * DAY * 1000;
    await redis.set(REFRESH_KEY(hash), JSON.stringify(record), 'EX', REMEMBERED_ABSOLUTE_SECONDS);

    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());
    expect(rotated.status).toBe(200);
    const maxAge = maxAgeOf(rotated);
    expect(maxAge).toBeGreaterThan(9 * DAY);
    expect(maxAge).toBeLessThanOrEqual(10 * DAY + 60);

    // The record the rotation wrote carries the same deadline: it too is the remaining lifetime, not another thirty days.
    const fresh = hashToken(cookieValue(sessionCookieOf(rotated)));
    expect(await redis.ttl(REFRESH_KEY(fresh))).toBeLessThanOrEqual(10 * DAY + 60);
  });

  it('a ticked box opens the long session with the password alone, and the code endpoint still refuses what it should', async () => {
    const { secret } = await enrolFactor(ctx.userId);

    // Since the owner's decision of 2026-12-24 no profile asks for a second factor, so the ticked box no longer decides whether a code is asked for:
    // the password opens the session and the cookie's lifetime is the remembered one. The endpoint below is kept, and exercised with a challenge
    // minted directly, because it is what a reversal would turn back on.
    const challenged = await signIn({ remember_me: true });
    expect(challenged.status).toBe(200);
    expect(challenged.body.data.challenge).toBeUndefined();
    // `remembered` travels in the challenge, not in the cookie the second step is asked from: a challenge minted without it is the ordinary session,
    // which is exactly what the assertion at the end of this case is about.
    const token = await issueChallenge('clinic', { user_id: ctx.userId, organization_id: ctx.organizationId, purpose: 'code', remembered: true });

    const wrong = await request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(sessionCookies(wrong)).toEqual([]);

    // A missing code is a validation refusal (400), a wrong one an authentication refusal (401). Neither may carry a session.
    const missing = await request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token });
    expect(missing.status).toBe(400);
    expect(sessionCookies(missing)).toEqual([]);

    // The same challenge, answered with the code the person actually has, opens the session - and it is the remembered one.
    const taken = await request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token, code: await freshCode(ctx.userId, secret) });
    expect(taken.status).toBe(200);
    expect(sessionCookies(taken)).toHaveLength(1);
    expect(maxAgeOf(taken)).toBeGreaterThan(REMEMBERED_ABSOLUTE_SECONDS - 60);
  });
});
