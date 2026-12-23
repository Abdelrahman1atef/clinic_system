import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_PASSWORD, sameSite } from '../setup/auth';
import { createStaff, enrolFactor, freshCode, rawCode } from '../setup/mfa';
import { msg, msgWith } from '../setup/i18n';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import * as authRepository from '../../src/modules/auth/auth.repository';
import { env, capabilitiesOf } from '../../src/config/env';
import { runAsOrganization } from '../../src/shared/request-context';
import * as mfaService from '../../src/modules/mfa/mfa.service';

/** 028 US7 (MVP v1.23 §6 rule 22, FR-031–FR-034, SC-005): the second step of a clinic sign-in. */
const login = (email: string, password = ADMIN_PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
const verify = (body: Record<string, unknown>) => request(app).post('/api/v1/auth/factor/verify').send(body);
const hasCookie = (res: { headers: Record<string, unknown> }) => ((res.headers['set-cookie'] as string[] | undefined) ?? []).some((c) => c.startsWith('clinic_rt='));
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });

describe('second factor at sign-in', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
  });
  beforeEach(() => resetOutbox());
  afterEach(() => setEnforcement(false));

  it('answers a user with a factor with a challenge — no session, no cookie — and the code opens it', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);

    const first = await login(staff.email);
    expect(first.status).toBe(200);
    expect(first.body.data.challenge).toBe('code');
    expect(typeof first.body.data.challenge_token).toBe('string');
    expect(first.body.data.expires_in).toBe(300);
    expect(first.body.data.token).toBeUndefined();
    expect(hasCookie(first)).toBe(false);

    const done = await verify({ challenge_token: first.body.data.challenge_token, code: await freshCode(staff.userId, factor.secret) });
    expect(done.status).toBe(200);
    expect(done.body.data.token).toEqual(expect.any(String));
    expect(hasCookie(done)).toBe(true);
    expect(done.body.data.user.mfa).toEqual({ enrolled: true, required: false });
    // The sealed secret, the replay marker and the hashed recovery codes never leave the server.
    for (const hidden of ['totp_secret', 'totp_last_step', 'recovery_codes', 'password_hash']) expect(done.body.data.user[hidden]).toBeUndefined();
  });

  it('refuses a replayed code, a wrong code and a spent or unknown challenge', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const code = await freshCode(staff.userId, factor.secret);

    const first = await login(staff.email);
    expect((await verify({ challenge_token: first.body.data.challenge_token, code })).status).toBe(200);
    // The challenge is single use.
    const spent = await verify({ challenge_token: first.body.data.challenge_token, code });
    expect(spent.status).toBe(401);
    expect(spent.body.message).toBe(msg('errors.challenge_invalid'));
    // The same code, even on a new sign-in, is accepted once.
    const second = await login(staff.email);
    const replay = await verify({ challenge_token: second.body.data.challenge_token, code });
    expect(replay.status).toBe(401);
    expect(replay.body.message).toBe(msg('errors.mfa_code_invalid'));

    const unknown = await verify({ challenge_token: 'not-a-token', code });
    expect(unknown.status).toBe(401);
    expect(unknown.body.message).toBe(msg('errors.challenge_invalid'));
    const wrong = await verify({ challenge_token: second.body.data.challenge_token, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toBe(msg('errors.mfa_code_invalid'));
  });

  it('a recovery code signs in once, is e-mailed, and cannot be used twice', async () => {
    const staff = await createStaff(ctx, ['receptionist']);
    const factor = await enrolFactor(staff.userId);
    const [code] = factor.recoveryCodes;

    const first = await login(staff.email);
    const done = await verify({ challenge_token: first.body.data.challenge_token, recovery_code: code });
    expect(done.status).toBe(200);
    expect(hasCookie(done)).toBe(true);
    const mail = outbox.find((m) => m.to === staff.email && m.subject === msg('mail.factor_recovery_used_subject'));
    expect(mail).toBeDefined();
    expect(mail!.text).toContain('9');

    const second = await login(staff.email);
    const again = await verify({ challenge_token: second.body.data.challenge_token, recovery_code: code });
    expect(again.status).toBe(401);
    expect(again.body.message).toBe(msg('errors.mfa_code_invalid'));
  });

  it('wrong codes share the password lock-out counter, and a failed code e-mail is sent once', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);
    const first = await login(staff.email);

    for (let i = 0; i < env.LOGIN_MAX_FAILURES; i++) {
      const res = await verify({ challenge_token: first.body.data.challenge_token, code: '111111' });
      expect(res.status).toBe(401);
    }
    expect(outbox.filter((m) => m.to === staff.email && m.subject === msg('mail.factor_failed_subject'))).toHaveLength(1);

    // Locked now: even the right password is refused, and so is a further code.
    const locked = await login(staff.email);
    expect(locked.status).toBe(423);
    expect(locked.body.message).toBe(msgWith('errors.account_locked', { minutes: env.LOGIN_LOCK_MINUTES }));
    expect((await verify({ challenge_token: first.body.data.challenge_token, code: '111111' })).status).toBe(423);

    await authRepository.clearLoginFailures(staff.userId);
  });

  it('Owners and Admins without a factor get the set-up step only; confirming signs them in with ten recovery codes', async () => {
    setEnforcement(true);
    const owner = await createStaff(ctx, ['admin']);

    const first = await login(owner.email);
    expect(first.status).toBe(200);
    expect(first.body.data.challenge).toBe('factor_setup');
    expect(first.body.data.token).toBeUndefined();
    expect(hasCookie(first)).toBe(false);

    // The challenge for set-up cannot be used as the code step.
    const early = await verify({ challenge_token: first.body.data.challenge_token, code: '123456' });
    expect(early.status).toBe(401);
    expect(early.body.message).toBe(msg('errors.challenge_invalid'));

    const setup = await request(app).post('/api/v1/auth/factor/setup').send({ challenge_token: first.body.data.challenge_token });
    expect(setup.status).toBe(200);
    expect(setup.body.data.otpauth_uri).toMatch(/^otpauth:\/\/totp\//);
    const again = await request(app).post('/api/v1/auth/factor/setup').send({ challenge_token: first.body.data.challenge_token });
    expect(again.body.data.secret).toBe(setup.body.data.secret);

    const wrong = await request(app).post('/api/v1/auth/factor/confirm').send({ challenge_token: first.body.data.challenge_token, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toBe(msg('errors.mfa_code_invalid'));
    // A new secret does not clear the failure counter (FR-033).
    expect(await authRepository.lockRemainingSeconds(owner.userId)).toBe(0);
    await request(app).post('/api/v1/auth/factor/setup').send({ challenge_token: first.body.data.challenge_token });
    expect(await authRepository.recordLoginFailure(owner.userId)).toBeGreaterThanOrEqual(2);

    const confirmed = await request(app).post('/api/v1/auth/factor/confirm').send({ challenge_token: first.body.data.challenge_token, code: rawCode(setup.body.data.secret) });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.recovery_codes).toHaveLength(10);
    expect(confirmed.body.data.recovery_codes[0]).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(confirmed.body.data.token).toEqual(expect.any(String));
    expect(hasCookie(confirmed)).toBe(true);
    expect(confirmed.body.data.user.mfa).toEqual({ enrolled: true, required: true });

    // From now on the same user gets the code step.
    await authRepository.clearLoginFailures(owner.userId);
    expect((await login(owner.email)).body.data.challenge).toBe('code');
  });

  it('does not require the factor of an Admin when the setting is off, and an Owner can require it for everyone', async () => {
    const staff = await createStaff(ctx, ['accountant']);
    expect((await login(staff.email)).body.data.token).toEqual(expect.any(String));

    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: true } });
    try {
      const first = await login(staff.email);
      expect(first.body.data.challenge).toBe('factor_setup');
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: false } });
    }
  });

  it('a password reset never opens a session for a user with a factor — it returns the challenge', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    await authRepository.saveResetToken('reset-token-mfa-1', staff.userId);

    const reset = await request(app).post('/api/v1/auth/reset-password').send({ token: 'reset-token-mfa-1', newPassword: 'Str0ng-Passw0rd' });
    expect(reset.status).toBe(200);
    expect(reset.body.data.challenge).toBe('code');
    expect(reset.body.data.token).toBeUndefined();
    expect(hasCookie(reset)).toBe(false);

    const done = await verify({ challenge_token: reset.body.data.challenge_token, code: await freshCode(staff.userId, factor.secret) });
    expect(done.status).toBe(200);
    expect(hasCookie(done)).toBe(true);
  });

  it('a user without a factor who is not required to have one still signs in with the password alone', async () => {
    const staff = await createStaff(ctx, ['assistant']);
    const res = await login(staff.email);
    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data.user.mfa).toEqual({ enrolled: false, required: false });
  });

  it('keeps the cross-site guard off the second step (it is a sign-in route) but refuses a malformed body', async () => {
    const res = await request(app).post('/api/v1/auth/factor/verify').set(sameSite()).send({ challenge_token: 'x' });
    expect(res.status).toBe(400);
  });
});


/**
 * 079 (owner decision, 2026-12-23): the second factor is a hosted feature. A clinic installs this on one machine, the person who set it up is the person
 * standing at it, and a six-digit prompt with no way past it is a clinic nobody can open.
 *
 * The profile is passed through the seam `capabilitiesOf` exists for - a test hands in a local profile rather than assigning over the running
 * installation's singleton, which would leak into every case after it. Each case asks the same question twice, once per profile, so the only difference
 * between the two answers is the switch under test.
 */
describe('the second factor on a local installation', () => {
  let ctx: SeededContext;
  const local = capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false });
  const hosted = capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false });
  // The organisation is in scope for both answers, because it is in scope in the product: `users` is FORCE ROW LEVEL SECURITY on `organization_id`, so a
  // call with no context reads no member at all, `challengeKind` finds nobody, and every profile answers `null` - a case that would pass for the local
  // profile without ever asking the question it is named for.
  const ask = (userId: string, able: typeof local) => runAsOrganization(ctx.organizationId, () => mfaService.challengeKind(userId, able));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
  });
  beforeEach(() => resetOutbox());
  afterEach(async () => {
    setEnforcement(false);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: false } });
  });

  it('asks an account that already enrolled a factor for nothing, and still asks it on hosted', async () => {
    // Enrolled on a build that asked. The prompt must not come back on a build that does not, or the Owner is locked out of his own clinic.
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);

    expect(await ask(staff.userId, local)).toBeNull();
    expect(await ask(staff.userId, hosted)).toBe('code');
  });

  it('does not send a privileged account to the setup step', async () => {
    // The screen the owner hit: `factor_setup` after the password, on the machine he had just installed.
    const owner = await createStaff(ctx, ['owner']);
    expect(await ask(owner.userId, local)).toBeNull();
    setEnforcement(true);
    try {
      expect(await ask(owner.userId, hosted)).toBe('factor_setup');
    } finally {
      setEnforcement(false);
    }
  });

  it('and the organisation cannot switch it back on', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const user = { id: staff.userId, organization: { mfa_required_for_all: true } };
    expect(await mfaService.isRequired(user, local)).toBe(false);
    expect(await mfaService.isRequired(user, hosted)).toBe(true);
  });

  it('answers a local sign-in with a session over the wire, and says the profile has no factor', async () => {
    // The wire, not the function: this is the response a browser gets, and the field the Security card reads has to be in it. A sibling of `user` was
    // dropped by `SessionPayload` on every sign-in path, and the card went on offering a factor that would never be asked for.
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);
    const previous = env.DEPLOYMENT_PROFILE;
    Object.assign(env as unknown as Record<string, unknown>, { DEPLOYMENT_PROFILE: 'local' });
    try {
      const res = await login(staff.email);
      expect(res.status).toBe(200);
      expect(res.body.data.challenge).toBeUndefined();
      expect(res.body.data.token).toEqual(expect.any(String));
      expect(hasCookie(res)).toBe(true);
      expect(res.body.data.user.mfa).toEqual({ enrolled: true, required: false });
      // The one the client reads, in the object it reads it from.
      expect(res.body.data.user.capabilities).toEqual({ mfa: false });
    } finally {
      Object.assign(env as unknown as Record<string, unknown>, { DEPLOYMENT_PROFILE: previous });
    }
  });

  it('while a hosted installation still answers a sign-in with the challenge', async () => {
    // The side that must not change, over HTTP and with the installation's own capabilities: challenge, no session, no cookie.
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);

    const first = await login(staff.email);
    expect(first.body.data.challenge).toBe('code');
    expect(hasCookie(first)).toBe(false);
    const done = await verify({ challenge_token: first.body.data.challenge_token, code: await freshCode(staff.userId, factor.secret) });
    expect(done.status).toBe(200);
    expect(hasCookie(done)).toBe(true);
  });
});

/**
 * **One teardown for the file, at the bottom.** `disconnectDb` closes the one `prisma` client the whole suite shares, so an `afterAll` inside a
 * `describe` closes it for every `describe` after that one - and those cases then fail with `Connection is closed` while the ones before them pass. The
 * second block in this file is new (#557), which is what turned a latent ordering bug into five failures in the block that ran second. Every other
 * suite with more than one block does it this way, and so does this one now.
 */
afterAll(disconnectDb);
