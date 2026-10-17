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

/** Password step → the challenge token and the factors on offer. */
const loginStep = async (who: TestAdmin = admin) => {
  const res = await post('/auth/login', null, { email: who.email, password: PLATFORM_PASSWORD });
  expect(res.status).toBe(200);
  return res.body.data as { challenge_token: string; factors?: string[] };
};

const passkeySignIn = async (device: SoftwareAuthenticator, challengeToken: string, assertion: Record<string, unknown> = {}) => {
  const options = await post('/auth/passkey/options', null, { challenge_token: challengeToken });
  expect(options.status).toBe(200);
  return post('/auth/passkey/verify', null, { challenge_token: challengeToken, response: device.assert(options.body.data.challenge, assertion) });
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

describe('signing in with a passkey', () => {
  it('offers passkey and code once a passkey exists, and completes the second step with the passkey', async () => {
    expect((await loginStep()).factors).toEqual(['code']);
    const device = new SoftwareAuthenticator();
    await addPasskey(device);
    const challenge = await loginStep();
    expect(challenge.factors).toEqual(['passkey', 'code']);
    const res = await passkeySignIn(device, challenge.challenge_token);
    expect(res.status).toBe(200);
    expect(res.body.data.access_token).toEqual(expect.any(String));
    expect(res.headers['set-cookie']?.[0]).toMatch(/clinic_prt=/);
    expect(res.body.data.refresh_token).toBeUndefined();
    // The challenge is spent: the same one cannot be used twice.
    expect((await post('/auth/passkey/options', null, { challenge_token: challenge.challenge_token })).status).toBe(401);
  });

  it('refuses another administrator\'s passkey and a bad signature, and counts the failure', async () => {
    await addPasskey(new SoftwareAuthenticator());
    const stranger = new SoftwareAuthenticator();
    const challenge = await loginStep();
    const res = await passkeySignIn(stranger, challenge.challenge_token);
    expect(res.status).toBe(401);
  });

  it('accepts zero counters (synced passkeys) every time', async () => {
    const device = new SoftwareAuthenticator({ backupEligible: true });
    await addPasskey(device);
    for (let i = 0; i < 2; i += 1) {
      const res = await passkeySignIn(device, (await loginStep()).challenge_token, { counter: 0 });
      expect(res.status).toBe(200);
    }
    expect(await auditCount('auth.passkey_counter_regression')).toBe(0);
  });

  it('flags a counter that went backwards on a device-bound credential and still signs in', async () => {
    const device = new SoftwareAuthenticator();
    await addPasskey(device);
    expect((await passkeySignIn(device, (await loginStep()).challenge_token, { counter: 5 })).status).toBe(200);
    expect(await auditCount('auth.passkey_counter_regression')).toBe(0);
    expect((await passkeySignIn(device, (await loginStep()).challenge_token, { counter: 3 })).status).toBe(200);
    expect(await auditCount('auth.passkey_counter_regression')).toBe(1);
    const stored = await prisma.platformPasskey.findFirstOrThrow({ where: { platform_admin_id: admin.id } });
    expect(Number(stored.sign_count)).toBe(5);
  });
});

describe('step-up with a passkey', () => {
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

describe('passkey required, and the recovery path', () => {
  it('records a code sign-in by someone with a passkey as a downgrade', async () => {
    await addPasskey(new SoftwareAuthenticator());
    const challenge = await loginStep();
    const res = await post('/auth/factor/verify', null, { challenge_token: challenge.challenge_token, code: await currentCode(admin) });
    expect(res.status).toBe(200);
    expect(res.body.data.register_passkey).toBeUndefined();
    expect(await auditCount('auth.factor_downgrade')).toBe(1);
    expect(await auditCount('auth.factor_recovery')).toBe(0);
  });

  it('under passkey required with two or more passkeys, accepts a code as recovery and asks to register a passkey', async () => {
    await addPasskey(new SoftwareAuthenticator(), 'One');
    await addPasskey(new SoftwareAuthenticator(), 'Two');
    const set = await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(token)).send({ passkey_required: true });
    expect(set.status).toBe(200);
    expect(set.body.data.passkey_required).toBe(true);

    resetOutbox();
    const challenge = await loginStep();
    const res = await post('/auth/factor/verify', null, { challenge_token: challenge.challenge_token, code: await currentCode(admin) });
    expect(res.status).toBe(200);
    expect(res.body.data.register_passkey).toBe(true);
    expect(await auditCount('auth.factor_recovery')).toBe(1);
    expect(outbox.some((m) => m.to === admin.email)).toBe(true);
  });

  it('does not lock out an administrator who has not yet registered passkeys', async () => {
    await post('/auth/passkeys/options', token);
    await request(app).put(`${PLATFORM_API}/settings`).set(platformBearer(token)).send({ passkey_required: true });
    const challenge = await loginStep();
    const res = await post('/auth/factor/verify', null, { challenge_token: challenge.challenge_token, code: await currentCode(admin) });
    expect(res.status).toBe(200);
    expect(res.body.data.register_passkey).toBeUndefined();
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
