import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { createStaff, enrolFactor, freshCode } from '../setup/mfa';
import { env, capabilitiesOf } from '../../src/config/env';
import { runAsOrganization } from '../../src/shared/request-context';
import { issueChallenge } from '../../src/shared/challenge';
import { outbox } from '../../src/shared/mailer';
import * as mfaService from '../../src/modules/mfa/mfa.service';

/**
 * **The second factor is off, on every profile** - the owner's decision of 2026-12-24. It was hosted-only from 2026-12-23; he then had it removed from
 * hosted as well, knowing what it costs: hosted is the only surface reachable from the internet, so a leaked password now stands between someone and a
 * clinic's patient records with nothing behind it.
 *
 * This file used to assert the opposite - challenges, a setup step, codes at sign-in - because that was the product. Those cases are **inverted rather
 * than deleted**: each one now asserts the state that replaced it, so a change that quietly puts the factor back fails here.
 *
 * The endpoints, the tables and the enrolment code are untouched, which is what makes the decision one line to reverse. They are still exercised: a
 * challenge is minted directly through `shared/challenge` - the same call `login` used to make - and the code step is driven over HTTP as before.
 */
const login = (email: string, password = ADMIN_PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
const verify = (body: Record<string, unknown>) => request(app).post('/api/v1/auth/factor/verify').send(body);
const hasCookie = (res: { headers: Record<string, unknown> }) => ((res.headers['set-cookie'] as string[] | undefined) ?? []).some((c) => c.startsWith('clinic_rt='));
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });

/** The token `login` used to mint, made here instead: the endpoints are unchanged, the sign-in no longer reaches them. */
const challengeFor = (userId: string, organizationId: string, purpose: 'code' | 'factor_setup') =>
  issueChallenge('clinic', { user_id: userId, organization_id: organizationId, purpose });

describe('second factor at sign-in', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
  });
  afterEach(() => setEnforcement(false));

  it('signs in with the password alone on the shipped profile, even for an account with an enrolled factor', async () => {
    // The case the decision is about: this account has a factor, and it is not asked for it.
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);

    const res = await login(staff.email);
    expect(res.status).toBe(200);
    expect(res.body.data.challenge).toBeUndefined();
    expect(res.body.data.challenge_token).toBeUndefined();
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(hasCookie(res)).toBe(true);
    // The sealed secret, the replay marker and the hashed recovery codes never leave the server.
    for (const hidden of ['totp_secret', 'totp_last_step', 'recovery_codes', 'password_hash']) expect(res.body.data.user[hidden]).toBeUndefined();
  });

  it('says the capability is off in the response the client reads', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    await enrolFactor(staff.userId);
    const res = await login(staff.email);
    // `enrolled` is still reported - the rows are still there - and `required` is false because nothing asks any more.
    expect(res.body.data.user.mfa).toEqual({ enrolled: true, required: false });
    expect(res.body.data.user.capabilities).toEqual({ mfa: false });
  });

  it('asks nothing of a privileged account, and nothing when the organisation requires it for everyone', async () => {
    setEnforcement(true);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: true } });
    try {
      const owner = await createStaff(ctx, ['owner']);
      const res = await login(owner.email);
      expect(res.status).toBe(200);
      expect(res.body.data.challenge).toBeUndefined();
      expect(hasCookie(res)).toBe(true);
      expect(await runAsOrganization(ctx.organizationId, () => mfaService.isRequired({ id: owner.userId, organization: { mfa_required_for_all: true } }))).toBe(false);
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: false } });
    }
  });

  it('keeps the code endpoint: a challenge that is minted still verifies a code, and still refuses a wrong one', async () => {
    // Nothing in the product mints this token now. The endpoint is kept - and covered - so reversing the decision is one line rather than a rebuild.
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const token = await challengeFor(staff.userId, ctx.organizationId, 'code');

    expect((await verify({ challenge_token: token, code: '000000' })).status).toBe(401);
    const done = await verify({ challenge_token: token, code: await freshCode(staff.userId, factor.secret) });
    expect(done.status).toBe(200);
    expect(hasCookie(done)).toBe(true);
  });

  /**
   * The one-use rules, at the endpoint. The two cases that used to carry these were deleted with the flow they drove (a sign-in no longer issues a
   * challenge), and the e2e journey that replaced one of them does not replay anything - so without these three the change would have removed the
   * coverage of a security property while saying it had not. The token is minted directly, which is the only way to reach the endpoint now.
   */
  it('refuses a challenge that was already spent', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const token = await challengeFor(staff.userId, ctx.organizationId, 'code');

    expect((await verify({ challenge_token: token, code: await freshCode(staff.userId, factor.secret) })).status).toBe(200);
    // The same token a second time: the challenge was consumed by the success above, so it is not a challenge any more.
    const again = await verify({ challenge_token: token, code: await freshCode(staff.userId, factor.secret) });
    expect(again.status).toBe(401);
    expect(hasCookie(again)).toBe(false);
    // The message, not only the status: a replayed code is also 401, so a status-only assertion would pass with the single-use guard removed. A spent
    // challenge is refused before any code is looked at, and says so.
    expect(again.body.message).toMatch(/security check did not pass/i);
  });

  it('refuses a code that was already used, even inside its own time step', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const code = await freshCode(staff.userId, factor.secret);
    expect((await verify({ challenge_token: await challengeFor(staff.userId, ctx.organizationId, 'code'), code })).status).toBe(200);

    const replay = await verify({ challenge_token: await challengeFor(staff.userId, ctx.organizationId, 'code'), code });
    expect(replay.status).toBe(401);
    // The clinic realm answers `errors.mfa_code_invalid` for a code that is right but already used - `errors.code_already_used` belongs to the platform
    // realm. The sequence is the proof of single use (without the guard the replay would be a 200 inside the same time step); the message pins that it
    // was refused as a code, not as a bad challenge.
    expect(replay.body.message).toMatch(/code is not valid/i);
    expect(hasCookie(replay)).toBe(false);
  });

  it('refuses a recovery code that was already used, and still accepts a fresh one', async () => {
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const [first, second] = factor.recoveryCodes;

    outbox.length = 0;
    const used = await verify({ challenge_token: await challengeFor(staff.userId, ctx.organizationId, 'code'), recovery_code: first });
    expect(used.status).toBe(200);
    // A sign-in response carries no `recovery_codes_left` - `statusOf` is its only producer - so the fact that the code was spent is the e-mail the
    // clinic sends when one is used, which is what the case this replaces asserted.
    expect(outbox.some((m) => m.to === staff.email)).toBe(true);

    const reuse = await verify({ challenge_token: await challengeFor(staff.userId, ctx.organizationId, 'code'), recovery_code: first });
    expect(reuse.status).toBe(401);
    expect(hasCookie(reuse)).toBe(false);
    expect((await verify({ challenge_token: await challengeFor(staff.userId, ctx.organizationId, 'code'), recovery_code: second })).status).toBe(200);
  });

  it('keeps the revert path: a capability that asks for the factor is still answered', async () => {
    // The literal object is deliberate, and it is per case: a shared helper would move every case at once the day somebody changes the default.
    const asking = { ...capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false }), mfa: true };
    const staff = await createStaff(ctx, ['doctor']);
    const factor = await enrolFactor(staff.userId);
    const enrolled = await runAsOrganization(ctx.organizationId, () => mfaService.challengeKind(staff.userId, asking));
    expect(enrolled).toBe('code');
    const owner = await createStaff(ctx, ['owner']);
    // `isRequired` reads `MFA_ENFORCE_PRIVILEGED` for the privileged-role rule, and the harness sets it false for every jest run; the capability alone
    // is not the whole rule. The owner's `factor_setup` above needs it for the same reason: an owner with no factor is only sent to set one up when the
    // privileged rule is on.
    setEnforcement(true);
    expect(await runAsOrganization(ctx.organizationId, () => mfaService.challengeKind(owner.userId, asking))).toBe('factor_setup');
    expect(await mfaService.isRequired({ id: staff.userId, organization: { mfa_required_for_all: true } }, asking)).toBe(true);
    setEnforcement(false);
    // And the code step that capability would drive still works.
    const token = await challengeFor(staff.userId, ctx.organizationId, 'code');
    expect((await verify({ challenge_token: token, code: await freshCode(staff.userId, factor.secret) })).status).toBe(200);
  });
});

/**
 * **One teardown for the file, at the bottom.** `disconnectDb` closes the one `prisma` client the whole suite shares, so an `afterAll` inside a
 * `describe` closes it for every `describe` after that one - and those cases then fail with `Connection is closed` while the ones before them pass.
 */
afterAll(disconnectDb);
