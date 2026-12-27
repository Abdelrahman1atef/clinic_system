import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { outbox } from '../../src/shared/mailer';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import * as totp from '../../src/shared/totp';
import {
  PLATFORM_API, PLATFORM_PASSWORD, consoleHeaders, createAdmin, currentCode, platformBearer, platformSignIn, stepUp, type TestAdmin,
} from '../setup/platform';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';

/**
 * 027 T033 (FR-020–FR-023, MVP v1.22 §25 P5–P8, research R5): the platform sign-in, the shared failure counter and lock, the idle timeout and the
 * session cookie.
 *
 * #694 removed the second step from the console: the password is the whole sign-in, on every profile. The cases that described the challenge, the
 * code, the recovery code and the passkey entry are kept below in the shape the change leaves them - the routes still exist and are still refused when
 * nothing issued them a token, and the stored factor is untouched - so a reversal is the constant, not a rewrite of this file. What each of them used
 * to prove is named where it stood.
 */
const post = (path: string, body: object = {}) => request(app).post(`${PLATFORM_API}${path}`).send(body);

beforeAll(() => setLimitOverride('platform-signin', 10_000));
beforeEach(resetDb);
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

const login = (admin: TestAdmin, password = PLATFORM_PASSWORD) => post('/auth/login', { email: admin.email, password });

describe('password step', () => {
  // #694 inverted: this case used to expect `{ challenge: 'code' }` and a challenge token. The password now answers with the session itself.
  it('answers the session for an active administrator, and issues no challenge at all', async () => {
    const admin = await createAdmin();
    const res = await login(admin);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.access_token).toBe('string');
    expect(res.body.data.admin).toMatchObject({ id: admin.id, email: admin.email, role: 'platform_owner' });
    expect(res.body.data.challenge).toBeUndefined();
    expect(res.body.data.challenge_token).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('refreshToken');
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('clinic_prt='));
    expect(cookie).toBeTruthy();
  });

  /**
   * #694: `verifyFactor` recorded the sign-in on the account and `startSession` does not, so the password-only path calls `touchLogin` itself. A line that
   * exists only because the step it replaced did it, with nothing that fails when it is dropped, is the shape this change was caught by twice - so this
   * case reads the row.
   */
  it('records the sign-in on the account, as the second step used to', async () => {
    const admin = await createAdmin();
    const before = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id }, select: { last_login_at: true } });
    expect(before.last_login_at).toBeNull();
    await platformSignIn(app, admin);
    const after = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id }, select: { last_login_at: true } });
    expect(after.last_login_at).not.toBeNull();
  });

  // #694: an administrator the old flow left in `pending_factor` has nothing left to set up. Every guarded route reads `status === 'active'`, so the
  // sign-in clears the status rather than handing out a session that is refused on its first request.
  it('signs in an administrator left pending_factor by the old flow, and clears the status', async () => {
    const admin = await createAdmin({ status: 'pending_factor' });
    const res = await login(admin);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.access_token).toBe('string');
    expect((await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } })).status).toBe('active');
    expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(res.body.data.access_token))).status).toBe(200);
  });

  it('refuses a wrong password, an unknown e-mail and a deactivated administrator with the same answer', async () => {
    const admin = await createAdmin();
    const deactivated = await createAdmin({ status: 'deactivated' });
    const wrong = await login(admin, 'Wrong-Password1');
    const unknown = await post('/auth/login', { email: 'nobody@platform.test', password: PLATFORM_PASSWORD });
    const off = await login(deactivated);
    for (const res of [wrong, unknown, off]) {
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(wrong.body.message);
    }
  });

  it('matches the e-mail case-insensitively', async () => {
    const admin = await createAdmin({ email: 'Mixed.Case@platform.test' });
    expect((await post('/auth/login', { email: 'mixed.case@PLATFORM.test', password: PLATFORM_PASSWORD })).status).toBe(200);
    void admin;
  });
});

describe('the second step, and the routes that served it (#694)', () => {
  // The cases that stood here proved the set-up secret, the first valid code, the ten recovery codes, replay protection, one step of clock skew, a
  // recovery code used once and the challenge's purpose. None of them has an entry any more: sign-in issues no challenge, so there is nothing for a
  // client to send to `/factor/setup`, `/factor/confirm` or `/factor/verify`. What is still worth proving is that the routes are still there and
  // still refuse, and that the factor of an enrolled administrator is left exactly as it was.
  it('issues no challenge, so the set-up and code routes refuse a token nothing handed out', async () => {
    const active = await createAdmin();
    const pending = await createAdmin({ status: 'pending_factor' });
    for (const admin of [active, pending]) {
      const res = await login(admin);
      expect(res.status).toBe(200);
      expect(res.body.data.challenge_token).toBeUndefined();
    }
    expect((await post('/auth/factor/setup', { challenge_token: 'not-a-challenge' })).status).toBe(401);
    expect((await post('/auth/factor/confirm', { challenge_token: 'not-a-challenge', code: '123456' })).status).toBe(401);
    expect((await post('/auth/factor/verify', { challenge_token: 'not-a-challenge', code: '123456' })).status).toBe(401);
    expect((await post('/auth/factor/verify', { challenge_token: 'not-a-challenge', recovery_code: 'AAAAA-AAAAA' })).status).toBe(401);
  });

  it('leaves an enrolled administrator\'s factor untouched, and consumes no recovery code', async () => {
    const admin = await createAdmin();
    const before = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    const session = await platformSignIn(app, admin);
    const after = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(after.totp_secret).toEqual(before.totp_secret);
    expect(after.recovery_codes).toEqual(before.recovery_codes);
    expect(after.factor_enrolled_at).toEqual(before.factor_enrolled_at);
    expect(after.totp_last_step).toBe(before.totp_last_step);
    const me = await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(session.token));
    expect(me.body.data.recovery_codes_left).toBe(10);
  });
});

describe('failures and lock', () => {
  // #694: the counter used to be shared by the password, the code and the recovery code. Only the password can reach it now, so this counts five wrong
  // passwords; the shared-counter behaviour it proved is unchanged for the calls that still exist.
  it('locks after five wrong passwords, and doubles the next lock', async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 5; i += 1) expect((await login(admin, 'Wrong-Password1')).status).toBe(401);

    const locked = await login(admin);
    expect(locked.status).toBe(423);
    expect(locked.body.error.retry_after_seconds).toBeGreaterThan(14 * 60);
    expect(locked.body.error.retry_after_seconds).toBeLessThanOrEqual(15 * 60);

    // The right password does not help while locked.
    expect((await login(admin)).status).toBe(423);

    // The second lock lasts twice as long.
    await redis.del(`platform:lock:${admin.id}`);
    for (let i = 0; i < 5; i += 1) await login(admin, 'Wrong-Password1');
    const second = await login(admin);
    expect(second.status).toBe(423);
    expect(second.body.error.retry_after_seconds).toBeGreaterThan(29 * 60);
  });

  it('clears the counter after a full sign-in', async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 4; i += 1) await login(admin, 'Wrong-Password1');
    await platformSignIn(app, admin);
    for (let i = 0; i < 4; i += 1) await login(admin, 'Wrong-Password1');
    expect((await login(admin)).status).toBe(200);
  });
});

describe('session: refresh, idle, logout', () => {
  it('refreshes from the cookie, rotates it, and refuses a cross-site call', async () => {
    const session = await platformSignIn(app, await createAdmin());
    const noHeaders = await request(app).post(`${PLATFORM_API}/auth/refresh`).set('Cookie', session.cookie);
    expect(noHeaders.status).toBe(403);

    const res = await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.access_token).toBeTruthy();
    const rotated = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('clinic_prt='))!.split(';')[0];
    expect(rotated).not.toBe(session.cookie);

    // The old cookie is spent.
    const reuse = await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie);
    expect(reuse.status).toBe(401);
  });

  it('refuses a refresh and a request after 15 minutes idle', async () => {
    const session = await platformSignIn(app, await createAdmin());
    const sid = (jwt.decode(session.token) as { sid: string }).sid;
    await redis.del(`platform:idle:${sid}`);

    const refresh = await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie);
    expect(refresh.status).toBe(401);
    expect(refresh.body.message).toMatch(/inactiv/i);

    const other = await platformSignIn(app, await createAdmin());
    const otherSid = (jwt.decode(other.token) as { sid: string }).sid;
    await redis.del(`platform:idle:${otherSid}`);
    expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(other.token))).status).toBe(401);
  });

  it('keeps an active session alive: each request touches the idle marker', async () => {
    const session = await platformSignIn(app, await createAdmin());
    const sid = (jwt.decode(session.token) as { sid: string }).sid;
    await redis.expire(`platform:idle:${sid}`, 30);
    expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(session.token))).status).toBe(200);
    expect(await redis.ttl(`platform:idle:${sid}`)).toBeGreaterThan(800);
  });

  it('does not count the console\'s own token refresh as activity (audit A11a-1)', async () => {
    // The console refreshes its token by itself every few minutes while the tab is open; re-arming the idle marker there
    // kept an unattended session alive for the whole refresh lifetime (§25 P1).
    const session = await platformSignIn(app, await createAdmin());
    const sid = (jwt.decode(session.token) as { sid: string }).sid;
    await redis.expire(`platform:idle:${sid}`, 30);
    const res = await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect(await redis.ttl(`platform:idle:${sid}`)).toBeLessThanOrEqual(30);
  });

  it('logs out: the cookie is cleared and cannot refresh again', async () => {
    const session = await platformSignIn(app, await createAdmin());
    const res = await request(app).post(`${PLATFORM_API}/auth/logout`).set(consoleHeaders()).set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect((res.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('clinic_prt=;') && c.includes('Max-Age=0'))).toBe(true);
    expect((await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie)).status).toBe(401);
  });

  it('refuses a deactivated administrator on the next request', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await prisma.platformAdmin.update({ where: { id: admin.id }, data: { status: 'deactivated' } });
    expect((await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(session.token))).status).toBe(401);
    expect((await request(app).post(`${PLATFORM_API}/auth/refresh`).set(consoleHeaders()).set('Cookie', session.cookie)).status).toBe(401);
  });
});

describe('step-up', () => {
  // #694 inverted, then re-decided: the window used to be opened by a fresh authenticator code. With no second factor it is opened by the password,
  // re-entered - a step down from something held to something known. The gate itself stays, because a stolen session is exactly what it exists to stop.
  it('guards sensitive routes until the password is re-entered, then for five minutes', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    const probe = () => request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token));
    const refused = await probe();
    expect(refused.status).toBe(403);

    // A wrong password does not open it, and it is the same answer as a wrong password anywhere else.
    const bad = await request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ password: 'Wrong-Password1' });
    expect(bad.status).toBe(401);
    expect((await probe()).status).toBe(403);

    const sid = (jwt.decode(session.token) as { sid: string }).sid;
    const opened = await request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ password: PLATFORM_PASSWORD });
    expect(opened.status).toBe(200);
    expect(await redis.ttl(`platform:stepup:${sid}`)).toBeGreaterThan(280);
    expect(await redis.ttl(`platform:stepup:${sid}`)).toBeLessThanOrEqual(300);

    const done = await probe();
    expect(done.status).toBe(200);
    expect(done.body.data.recovery_codes).toHaveLength(10);

    await redis.del(`platform:stepup:${sid}`);
    expect((await probe()).status).toBe(403);
  });

  // #694: it is a re-entry, not a sign-in. A window must not create a session, and the right password must not be usable to mint one from here.
  it('opens the window without creating a session or a token', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    // `auth.login` is what the trail calls it; `auth.login.succeeded` is the log event, and counting that compared zero with zero. The entry is
    // written after the answer, so both counts wait for what is pending.
    const signIns = async () => (await settle(), prisma.platformAuditLog.count({ where: { action: 'auth.login', outcome: 'success' } }));
    const before = await signIns();
    expect(before).toBeGreaterThan(0);
    const opened = await request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ password: PLATFORM_PASSWORD });
    expect(opened.status).toBe(200);
    expect(opened.body.data.access_token).toBeUndefined();
    expect((opened.headers['set-cookie'] as unknown as string[] | undefined) ?? []).toEqual([]);
    expect(await signIns()).toBe(before);
  });

  // #694: a password prompt that can be guessed is worse than no gate, because it looks like one. It counts on the same counter as sign-in.
  it('counts a wrong password on the sign-in counter, and locks like a sign-in', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    const attempt = () => request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ password: 'Wrong-Password1' });
    for (let i = 0; i < 4; i += 1) expect((await attempt()).status).toBe(401);
    expect(await redis.get(`platform:fail:${admin.id}`)).toBe('4');
    expect((await attempt()).status).toBe(401);
    // The fifth wrong password is the lock: even the right one is refused now, and the gate stays shut.
    const locked = await request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ password: PLATFORM_PASSWORD });
    expect(locked.status).toBe(423);
    expect((await request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token))).status).toBe(403);
  });

  it('replaces the recovery-code set: the old codes are gone from the stored row', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    const before = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    const res = await request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token));
    expect(res.status).toBe(200);
    const after = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(after.recovery_codes).not.toEqual(before.recovery_codes);
    expect(JSON.stringify(after.recovery_codes)).not.toContain(admin.recoveryCodes[2].replace('-', '').toLowerCase());
  });

  it('changes the password with a step-up, refuses the same password and e-mails the administrator', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    outbox.length = 0;
    const call = (body: object) => request(app).post(`${PLATFORM_API}/auth/change-password`).set(platformBearer(session.token)).send(body);
    expect((await call({ current_password: 'Wrong-Password1', new_password: 'Brand-New-Pass9' })).status).toBe(401);
    expect((await call({ current_password: PLATFORM_PASSWORD, new_password: PLATFORM_PASSWORD })).status).toBe(422);
    expect((await call({ current_password: PLATFORM_PASSWORD, new_password: 'weak' })).status).toBe(400);
    expect((await call({ current_password: PLATFORM_PASSWORD, new_password: 'Brand-New-Pass9' })).status).toBe(200);
    expect(outbox.some((m) => m.to === admin.email)).toBe(true);
    expect((await login(admin, 'Brand-New-Pass9')).status).toBe(200);
    expect((await login(admin)).status).toBe(401);
  });
});

describe('own account', () => {
  it('reads the signed-in administrator and the recovery codes left, never a secret', async () => {
    const admin = await createAdmin({ role: 'platform_viewer' });
    const session = await platformSignIn(app, admin);
    const res = await request(app).get(`${PLATFORM_API}/auth/me`).set(platformBearer(session.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ admin: { id: admin.id, role: 'platform_viewer', status: 'active' }, recovery_codes_left: 10 });
    expect(JSON.stringify(res.body)).not.toMatch(/password|totp|secret|hash/i);
  });
});

/**
 * Audit C2-06: the attempt is counted BEFORE the password is compared. The old check-then-act (lock check, bcrypt, then record the failure) let any number of
 * parallel guesses pass the lock check before the first failure was written; the password change had no counter at all.
 */
describe('password attempts are counted before the comparison (C2-06)', () => {
  it('lets only the first five of many parallel wrong passwords reach bcrypt, then locks', async () => {
    const admin = await createAdmin();
    const compare = jest.spyOn(bcrypt, 'compare');
    try {
      const answers = await Promise.all(Array.from({ length: 20 }, () => login(admin, 'Wrong-Password1')));
      expect(compare.mock.calls.filter(([plain]) => plain === 'Wrong-Password1').length).toBeLessThanOrEqual(5);
      expect(answers.every((r) => r.status === 401 || r.status === 423)).toBe(true);
      expect((await login(admin)).status).toBe(423);
    } finally {
      compare.mockRestore();
    }
  });

  it('a burst of 20 parallel wrong passwords takes ONE lock step: 15 minutes, level 1, never stacked', async () => {
    const admin = await createAdmin();
    await Promise.all(Array.from({ length: 20 }, () => login(admin, 'Wrong-Password1')));
    const ttl = await redis.ttl(`platform:lock:${admin.id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(900);
    expect(await redis.get(`platform:locklevel:${admin.id}`)).toBe('1');
  });

  // #694 inverted: this case used to prove that the code step counted its attempt before comparing, on the same counter as the password. The code step
  // has no entry any more, so what it proves now is the boundary that is still reachable - a token nothing issued is refused before any comparison, and
  // a caller cannot spend an administrator's attempt budget through a route that cannot sign anyone in.
  it('the code route refuses a token nothing issued, before any comparison, and counts no attempt', async () => {
    const admin = await createAdmin();
    const verify = jest.spyOn(totp, 'verify');
    try {
      const answers = await Promise.all(Array.from({ length: 20 }, () => post('/auth/factor/verify', { challenge_token: 'not-a-challenge', code: '000000' })));
      expect(answers.every((r) => r.status === 401)).toBe(true);
      expect(verify.mock.calls.length).toBe(0);
      expect(await redis.get(`platform:fail:${admin.id}`)).toBeNull();
      expect(await redis.ttl(`platform:lock:${admin.id}`)).toBeLessThan(0);
    } finally {
      verify.mockRestore();
    }
  });

  it('a correct password gives its attempt back: ten correct sign-ins never lock', async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 10; i += 1) expect((await login(admin)).status).toBe(200);
    expect(await redis.get(`platform:fail:${admin.id}`)).toBeNull();
  });

  it('the password change counts wrong current passwords on the same counter, then refuses even the right one', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    const call = (current: string) =>
      request(app).post(`${PLATFORM_API}/auth/change-password`).set(platformBearer(session.token)).send({ current_password: current, new_password: 'Brand-New-Pass9' });
    for (let i = 0; i < 5; i += 1) expect((await call('Wrong-Password1')).status).toBe(401);
    expect((await call(PLATFORM_PASSWORD)).status).toBe(423);
    expect((await login(admin)).status).toBe(423);
  });
});
