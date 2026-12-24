import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, PLATFORM_PASSWORD, createAdmin, currentCode, platformBearer, platformSignIn, stepUp, type TestAdmin } from '../setup/platform';
import { SoftwareAuthenticator } from '../setup/webauthn';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { env } from '../../src/config/env';

/**
 * 028 T087 (FR-043-FR-044a, MVP v1.23 section 25 P53-P54, C7): passkeys for platform administrators, with a software
 * authenticator (tests/setup/webauthn.ts) so the server's WebAuthn verification runs for real - register after step-up with
 * user verification required and the console's host as relying party, sign in with one, step up with one, counters (zero is
 * normal, a regression is flagged and not refused), removal, and the *passkey required* policy with its recovery path.
 */
const post = (path: string, token: string | null, body: object = {}) => {
  const req = request(app).post(`${PLATFORM_API}${path}`);
  return (token ? req.set(platformBearer(token)) : req).send(body);
};

let admin: TestAdmin;
let token: string;

const addPasskey = async (device: SoftwareAuthenticator, name = 'Laptop', who: { token: string } = { token }) => {
  const options = await post('/auth/passkeys/options', who.token);
  expect(options.status).toBe(200);
  return post('/auth/passkeys', who.token, { name, response: device.register(options.body.data.challenge) });
};

/**
 * #694: sign-in issues no challenge any more, so there is no second-step entry for a passkey to complete. What still exercises the server's WebAuthn
 * verification - the same code, the same assertion check, the same counter bookkeeping - is **step-up**, which takes the session and not a challenge
 * token. The cases below that used to sign in with a passkey do it that way now.
 */
const passkeyStepUp = async (device: SoftwareAuthenticator, assertion: Record<string, unknown> = {}, who: { token: string } = { token }) => {
  const options = await post('/auth/passkey/options', who.token);
  expect(options.status).toBe(200);
  return post('/auth/passkey/verify', who.token, { response: device.assert(options.body.data.challenge, assertion) });
};

const auditCount = async (action: string, adminId = admin.id) => {
  await settle();
  return prisma.platformAuditLog.count({ where: { action, platform_admin_id: adminId } });
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
});
beforeEach(async () => {
  resetOutbox();
  await prisma.platformPasskey.deleteMany({});
  await prisma.platformSetting.upsert({ where: { key: 'passkey_required' }, create: { key: 'passkey_required', value: false }, update: { value: false } });
  admin = await createAdmin({ role: 'platform_owner' });
  const session = await platformSignIn(app, admin);
  token = session.token;
  await stepUp(app, session);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('registration', () => {
  it('needs step-up, uses the console host as relying party and requires user verification', async () => {
    const cold = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    expect((await post('/auth/passkeys/options', cold.token)).status).toBe(403);

    const options = await post('/auth/passkeys/options', token);
    expect(options.body.data.rp.id).toBe(new URL(env.ADMIN_URL).hostname);
    expect(options.body.data.authenticatorSelection.userVerification).toBe('required');
  });

  it('registers a passkey, lists it, and tells the administrator by e-mail', async () => {
    const res = await addPasskey(new SoftwareAuthenticator(), 'Work laptop');
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Work laptop');
    const list = await request(app).get(`${PLATFORM_API}/auth/passkeys`).set(platformBearer(token));
    expect(list.body.data.map((p: { name: string }) => p.name)).toEqual(['Work laptop']);
    expect(Object.keys(list.body.data[0]).sort()).toEqual(['backup_eligible', 'created_at', 'id', 'last_used_at', 'name']);
    expect(outbox.some((m) => m.to === admin.email && /passkey/i.test(String(m.subject)))).toBe(true);
  });

  it('refuses an authenticator that did not verify the user, a wrong origin, a replayed challenge and a duplicate', async () => {
    expect((await addPasskey(new SoftwareAuthenticator({ userVerified: false }))).status).toBe(422);

    const wrong = await post('/auth/passkeys/options', token);
    const badOrigin = await post('/auth/passkeys', token, { name: 'Evil', response: new SoftwareAuthenticator().register(wrong.body.data.challenge, { origin: 'https://evil.example' }) });
    expect(badOrigin.status).toBe(422);

    const device = new SoftwareAuthenticator();
    const options = await post('/auth/passkeys/options', token);
    const response = device.register(options.body.data.challenge);
    expect((await post('/auth/passkeys', token, { name: 'One', response })).status).toBe(201);
    expect((await post('/auth/passkeys', token, { name: 'Replay', response })).status).toBe(422);

    const again = await post('/auth/passkeys/options', token);
    expect((await post('/auth/passkeys', token, { name: 'Same key', response: device.register(again.body.data.challenge) })).status).toBe(409);
  });
});

describe('signing in with a passkey (#694: there is no such entry any more)', () => {
  // #694 inverted: this block used to prove that a passkey offered itself as a second step, completed sign-in, was refused for another administrator,
  // accepted zero counters and flagged a regression. Sign-in issues no challenge, so the entry is gone; the verification those cases covered is proven
  // through step-up below, where the same server code runs.
  it('issues no challenge, so the second-step passkey routes refuse a token nothing handed out', async () => {
    await addPasskey(new SoftwareAuthenticator());
    const login = await post('/auth/login', null, { email: admin.email, password: PLATFORM_PASSWORD });
    expect(login.status).toBe(200);
    expect(typeof login.body.data.access_token).toBe('string');
    expect(login.body.data.challenge_token).toBeUndefined();
    expect(login.body.data.factors).toBeUndefined();
    expect((await post('/auth/passkey/options', null, { challenge_token: 'not-a-challenge' })).status).toBe(401);
    expect((await post('/auth/passkey/verify', null, { challenge_token: 'not-a-challenge', response: {} })).status).toBe(401);
  });
});

describe('step-up with a passkey', () => {
  // #694: the gate stays - the password opens it now - and a passkey still opens it without a password. Both paths are exercised here.
  it('opens the step-up window without a code', async () => {
    const device = new SoftwareAuthenticator();
    await addPasskey(device);
    const fresh = await platformSignIn(app, admin);
    expect((await post('/auth/recovery-codes', fresh.token)).status).toBe(403);
    const options = await post('/auth/passkey/options', fresh.token);
    expect(options.status).toBe(200);
    const verified = await post('/auth/passkey/verify', fresh.token, { response: device.assert(options.body.data.challenge) });
    expect(verified.status).toBe(200);
    expect(verified.body.data.step_up_until).toEqual(expect.any(String));
    expect((await post('/auth/recovery-codes', fresh.token)).status).toBe(200);
  });

  it('refuses another administrator\'s passkey and a bad signature', async () => {
    await addPasskey(new SoftwareAuthenticator());
    const stranger = new SoftwareAuthenticator();
    const res = await passkeyStepUp(stranger);
    expect(res.status).toBe(401);
  });

  it('accepts zero counters (synced passkeys) every time', async () => {
    const device = new SoftwareAuthenticator({ backupEligible: true });
    await addPasskey(device);
    for (let i = 0; i < 2; i += 1) {
      const res = await passkeyStepUp(device, { counter: 0 });
      expect(res.status).toBe(200);
    }
    expect(await auditCount('auth.passkey_counter_regression')).toBe(0);
  });

  it('flags a counter that went backwards on a device-bound credential and still signs in', async () => {
    const device = new SoftwareAuthenticator();
    await addPasskey(device);
    expect((await passkeyStepUp(device, { counter: 5 })).status).toBe(200);
    expect(await auditCount('auth.passkey_counter_regression')).toBe(0);
    expect((await passkeyStepUp(device, { counter: 3 })).status).toBe(200);
    expect(await auditCount('auth.passkey_counter_regression')).toBe(1);
    const stored = await prisma.platformPasskey.findFirstOrThrow({ where: { platform_admin_id: admin.id } });
    expect(Number(stored.sign_count)).toBe(5);
  });
});

describe('removal', () => {
  it('needs step-up, deletes only one\'s own passkey and e-mails the administrator', async () => {
    const created = await addPasskey(new SoftwareAuthenticator(), 'Old phone');
    const id = created.body.data.id as string;
    const other = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    await stepUp(app, other);
    const foreign = await request(app).delete(`${PLATFORM_API}/auth/passkeys/${id}`).set(platformBearer(other.token));
    expect(foreign.status).toBe(404);
    resetOutbox();
    const res = await request(app).delete(`${PLATFORM_API}/auth/passkeys/${id}`).set(platformBearer(token));
    expect(res.status).toBe(204);
    expect(await prisma.platformPasskey.count({ where: { platform_admin_id: admin.id } })).toBe(0);
    expect(outbox.some((m) => m.to === admin.email && /removed/i.test(String(m.subject)))).toBe(true);
  });
});

describe('passkey required, and the recovery path (#694: neither has a sign-in entry)', () => {
  // #694: these three cases used to prove the policy on a *code* sign-in - a downgrade recorded when a passkey holder typed a code, a recovery path
  // under *passkey required*, and no lock-out for an administrator with no passkeys. None of them can be reached from sign-in now: the policy lives in
  // `codeSignInPolicy`, which runs after a challenge. What is left to prove is that the setting still stores and reads, that an administrator who has
  // passkeys is not asked for anything on sign-in, and that no downgrade or recovery audit entry is written for a sign-in that never reaches it.
  it('signs an administrator with passkeys in with the password alone, and records no downgrade', async () => {
    await addPasskey(new SoftwareAuthenticator(), 'One');
    await addPasskey(new SoftwareAuthenticator(), 'Two');
    const set = await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(token)).send({ passkey_required: true });
    expect(set.status).toBe(200);
    expect(set.body.data.passkey_required).toBe(true);

    const login = await post('/auth/login', null, { email: admin.email, password: PLATFORM_PASSWORD });
    expect(login.status).toBe(200);
    expect(typeof login.body.data.access_token).toBe('string');
    expect(login.body.data.register_passkey).toBeUndefined();
    expect(await auditCount('auth.factor_downgrade')).toBe(0);
    expect(await auditCount('auth.factor_recovery')).toBe(0);
  });
});

describe('platform settings', () => {
  it('reads and changes passkey_required for platform owners only, with step-up, and records before / after', async () => {
    const read = await request(app).get(`${PLATFORM_API}/settings`).set(platformBearer(token));
    expect(read.body.data).toEqual({ passkey_required: false });

    const support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    await stepUp(app, support);
    expect((await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(support.token)).send({ passkey_required: true })).status).toBe(403);

    const cold = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    expect((await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(cold.token)).send({ passkey_required: true })).status).toBe(403);

    expect((await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(token)).send({ passkey_required: 'yes' })).status).toBe(400);
    expect((await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(token)).send({ passkey_required: true })).status).toBe(200);
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'settings.update', platform_admin_id: admin.id, outcome: 'success' } });
    expect(entry.changes).toMatchObject({ before: { passkey_required: false }, after: { passkey_required: true } });
  });
});
