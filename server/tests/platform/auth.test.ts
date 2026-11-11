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

/**
 * 027 T033 (FR-020–FR-023, MVP v1.22 §25 P5–P8, research R5): the platform sign-in — password then authenticator code,
 * factor set-up with recovery codes, replay protection, the shared failure counter and lock, the idle timeout, the
 * step-up window and the session cookie.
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
  it('answers a code challenge for an active administrator', async () => {
    const admin = await createAdmin();
    const res = await login(admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ challenge: 'code' });
    expect(typeof res.body.data.challenge_token).toBe('string');
  });

  it('answers a factor set-up challenge while the authenticator is not set up', async () => {
    const admin = await createAdmin({ status: 'pending_factor' });
    expect((await login(admin)).body.data.challenge).toBe('factor_setup');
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

describe('factor set-up', () => {
  it('shows the secret once per challenge, activates on the first valid code and returns ten recovery codes', async () => {
    const admin = await createAdmin({ status: 'pending_factor' });
    const challenge = (await login(admin)).body.data.challenge_token as string;

    const first = await post('/auth/factor/setup', { challenge_token: challenge });
    expect(first.status).toBe(200);
    expect(first.body.data.otpauth_uri).toContain(`secret=${first.body.data.secret}`);
    expect((await post('/auth/factor/setup', { challenge_token: challenge })).body.data.secret).toBe(first.body.data.secret);

    const wrong = await post('/auth/factor/confirm', { challenge_token: challenge, code: '000000' });
    expect(wrong.status).toBe(401);

    const code = totp.codeAt(first.body.data.secret, totp.stepOf(Date.now()));
    const confirmed = await post('/auth/factor/confirm', { challenge_token: challenge, code });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.recovery_codes).toHaveLength(10);
    expect(confirmed.body.data.access_token).toBeTruthy();
    expect(confirmed.body.data.admin).toMatchObject({ id: admin.id, role: 'platform_owner' });
    expect(JSON.stringify(confirmed.body)).not.toContain('refreshToken');

    const stored = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(stored.status).toBe('active');
    expect(stored.factor_enrolled_at).not.toBeNull();
    // The secret is sealed, and a recovery code is never stored in the clear.
    expect(JSON.stringify(stored.totp_secret)).not.toContain(first.body.data.secret);
    expect(JSON.stringify(stored.recovery_codes)).not.toContain(confirmed.body.data.recovery_codes[0].replace('-', ''));
  });

  it('refuses the set-up routes with a code challenge, and the code route with a set-up challenge', async () => {
    const active = await createAdmin();
    const pending = await createAdmin({ status: 'pending_factor' });
    const codeChallenge = (await login(active)).body.data.challenge_token;
    const setupChallenge = (await login(pending)).body.data.challenge_token;
    expect((await post('/auth/factor/setup', { challenge_token: codeChallenge })).status).toBe(401);
    expect((await post('/auth/factor/verify', { challenge_token: setupChallenge, code: '123456' })).status).toBe(401);
    expect((await post('/auth/factor/setup', { challenge_token: 'not-a-challenge' })).status).toBe(401);
  });
});

describe('code step', () => {
  it('signs in with a current code and sets the session cookie', async () => {
    const admin = await createAdmin();
    const challenge = (await login(admin)).body.data.challenge_token;
    const res = await post('/auth/factor/verify', { challenge_token: challenge, code: await currentCode(admin) });
    expect(res.status).toBe(200);
    expect(res.body.data.admin.email).toBe(admin.email);
    expect(res.body.data.recovery_codes_left).toBe(10);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('clinic_prt='))!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/platform/auth');
    expect(cookie).not.toMatch(/Domain=/i);
    // The clinic cookie is never set by the platform realm.
    expect((res.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('clinic_rt='))).toBe(false);
  });

  it('refuses a replayed code (code_already_used) but accepts the next step', async () => {
    const admin = await createAdmin();
    const code = await currentCode(admin);
    const first = (await login(admin)).body.data.challenge_token;
    expect((await post('/auth/factor/verify', { challenge_token: first, code })).status).toBe(200);
    const second = (await login(admin)).body.data.challenge_token;
    const replay = await post('/auth/factor/verify', { challenge_token: second, code });
    expect(replay.status).toBe(401);
    expect(replay.body.message).toMatch(/already used/i);
    const next = totp.codeAt(admin.secret, totp.stepOf(Date.now()) + 1);
    expect((await post('/auth/factor/verify', { challenge_token: second, code: next })).status).toBe(200);
  });

  it('accepts one step of clock skew either side and refuses two', async () => {
    const admin = await createAdmin();
    const attempt = async (offset: number) => {
      const challenge = (await login(admin)).body.data.challenge_token;
      return post('/auth/factor/verify', { challenge_token: challenge, code: await currentCode(admin, offset) });
    };
    expect((await attempt(-1)).status).toBe(200);
    expect((await attempt(1)).status).toBe(200);
    expect((await attempt(-2)).status).toBe(401);
    expect((await attempt(2)).status).toBe(401);
  });

  it('uses a recovery code once, tells the administrator by e-mail and counts what is left', async () => {
    const admin = await createAdmin();
    outbox.length = 0;
    const challenge = (await login(admin)).body.data.challenge_token;
    const res = await post('/auth/factor/verify', { challenge_token: challenge, recovery_code: admin.recoveryCodes[0] });
    expect(res.status).toBe(200);
    expect(res.body.data.recovery_codes_left).toBe(9);
    expect(outbox.some((m) => m.to === admin.email)).toBe(true);

    const again = (await login(admin)).body.data.challenge_token;
    const reuse = await post('/auth/factor/verify', { challenge_token: again, recovery_code: admin.recoveryCodes[0] });
    expect(reuse.status).toBe(401);
    // Case and the dash do not matter.
    const loose = admin.recoveryCodes[1].replace('-', '').toLowerCase();
    expect((await post('/auth/factor/verify', { challenge_token: again, recovery_code: loose })).status).toBe(200);
  });
});

describe('failures and lock', () => {
  it('locks after five failures shared by password, code and recovery code, and doubles the next lock', async () => {
    const admin = await createAdmin();
    await login(admin, 'Wrong-Password1');
    await login(admin, 'Wrong-Password1');
    const challenge = (await login(admin)).body.data.challenge_token;
    await post('/auth/factor/verify', { challenge_token: challenge, code: '000000' });
    await post('/auth/factor/verify', { challenge_token: challenge, recovery_code: 'AAAAA-AAAAA' });
    const fifth = await login(admin, 'Wrong-Password1');
    expect(fifth.status).toBe(401);

    const locked = await login(admin);
    expect(locked.status).toBe(423);
    expect(locked.body.error.retry_after_seconds).toBeGreaterThan(14 * 60);
    expect(locked.body.error.retry_after_seconds).toBeLessThanOrEqual(15 * 60);

    // The right code does not help while locked.
    expect((await post('/auth/factor/verify', { challenge_token: challenge, code: await currentCode(admin) })).status).toBe(423);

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
  it('guards sensitive routes until a fresh code is entered, then for five minutes', async () => {
    const session = await platformSignIn(app, await createAdmin());
    const probe = () => request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token));
    const refused = await probe();
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/code/i);

    const bad = await request(app).post(`${PLATFORM_API}/auth/step-up`).set(platformBearer(session.token)).send({ code: '000000' });
    expect(bad.status).toBe(401);

    await stepUp(app, session);
    const sid = (jwt.decode(session.token) as { sid: string }).sid;
    expect(await redis.ttl(`platform:stepup:${sid}`)).toBeGreaterThan(280);
    expect(await redis.ttl(`platform:stepup:${sid}`)).toBeLessThanOrEqual(300);

    const done = await probe();
    expect(done.status).toBe(200);
    expect(done.body.data.recovery_codes).toHaveLength(10);

    await redis.del(`platform:stepup:${sid}`);
    expect((await probe()).status).toBe(403);
  });

  it('replaces the recovery-code set: the old codes stop working', async () => {
    const admin = await createAdmin();
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    await request(app).post(`${PLATFORM_API}/auth/recovery-codes`).set(platformBearer(session.token));
    const challenge = (await login(admin)).body.data.challenge_token;
    expect((await post('/auth/factor/verify', { challenge_token: challenge, recovery_code: admin.recoveryCodes[2] })).status).toBe(401);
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

  it('the code step counts its attempt before the comparison too: 20 parallel wrong codes lock once, on the same counter', async () => {
    const admin = await createAdmin();
    const challenge = (await login(admin)).body.data.challenge_token;
    const verify = jest.spyOn(totp, 'verify');
    try {
      const answers = await Promise.all(Array.from({ length: 20 }, () => post('/auth/factor/verify', { challenge_token: challenge, code: '000000' })));
      expect(answers.every((r) => r.status === 401 || r.status === 423)).toBe(true);
      expect(verify.mock.calls.length).toBeLessThanOrEqual(10); // each comparison runs verify at most twice; only five attempts reach it
      expect(await redis.ttl(`platform:lock:${admin.id}`)).toBeLessThanOrEqual(900);
      expect(await redis.get(`platform:locklevel:${admin.id}`)).toBe('1');
      expect((await post('/auth/factor/verify', { challenge_token: challenge, code: await currentCode(admin) })).status).toBe(423);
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
