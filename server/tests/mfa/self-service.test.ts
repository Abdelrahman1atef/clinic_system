import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, provisionRoles, loginAs, bearer, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { enrolFactor, factorOf, freshCode, rawCode } from '../setup/mfa';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import * as authRepository from '../../src/modules/auth/auth.repository';
import { issueChallenge } from '../../src/shared/challenge';
import bcrypt from 'bcryptjs';

/** 028 US7 (MVP v1.23 §6 rule 22, FR-034, FR-035): the user's own factor, an administrator's reset and the console's reset. */
let ctx: SeededContext;
let admin: { userId: string; email: string; token: string };

const factor = (token: string) => request(app).get('/api/v1/users/me/factor').set(bearer(token));
const resetOf = (token: string, id: string) => request(app).post(`/api/v1/users/${id}/factor/reset`).set(bearer(token));

/** Turns the factor on through the API (set up, then the first code) and returns the secret and the recovery codes. */
const turnOn = async (token: string) => {
  const setup = await request(app).post('/api/v1/auth/factor/setup').set(bearer(token)).send({});
  expect(setup.status).toBe(200);
  const confirm = await request(app).post('/api/v1/auth/factor/confirm').set(bearer(token)).send({ code: rawCode(setup.body.data.secret) });
  expect(confirm.status).toBe(200);
  return { secret: setup.body.data.secret as string, recoveryCodes: confirm.body.data.recovery_codes as string[] };
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  await startAudit();
  ctx = await seedOrgBranchAdmin();
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
  admin = { userId: ctx.userId, email: 'admin@test.clinic', token: await loginAs(app) };
});
beforeEach(() => resetOutbox());
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('own factor', () => {
  // #98: the set-up screen called `POST /auth/factor/setup` twice per screen in a development build (React StrictMode runs the
  // effect, cleans up, then runs it again), and the two calls arrived together. Each read an empty slot, each minted a secret,
  // and the second write stranded the first - so the count of outstanding enrolment secrets was not one per screen.
  it('mints one secret per set-up, even when two calls arrive together', async () => {
    const me = await createUserWithRoles(app, ctx, ['doctor']);
    const [first, second] = await Promise.all([
      request(app).post('/api/v1/auth/factor/setup').set(bearer(me.token)).send({}),
      request(app).post('/api/v1/auth/factor/setup').set(bearer(me.token)).send({}),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.body.data.secret).toBe(second.body.data.secret);
    // A third call a moment later is the same secret too: the slot holds one, not a queue.
    const third = await request(app).post('/api/v1/auth/factor/setup').set(bearer(me.token)).send({});
    expect(third.body.data.secret).toBe(first.body.data.secret);
  });

  it('reports the state, turns on from a session, refuses a second set-up, replaces recovery codes and turns off with a code', async () => {
    const me = await createUserWithRoles(app, ctx, ['doctor']);
    expect((await factor(me.token)).body.data).toEqual({ enrolled: false, required: false, recovery_codes_left: 0 });

    const on = await turnOn(me.token);
    expect(on.recoveryCodes).toHaveLength(10);
    expect((await factor(me.token)).body.data).toEqual({ enrolled: true, required: false, recovery_codes_left: 10 });
    expect((await request(app).post('/api/v1/auth/factor/setup').set(bearer(me.token)).send({})).status).toBe(409);

    // New recovery codes need a current code; the old ones stop working.
    const wrong = await request(app).post('/api/v1/users/me/factor/recovery-codes').set(bearer(me.token)).send({ code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toBe(msg('errors.mfa_code_invalid'));
    const fresh = await request(app).post('/api/v1/users/me/factor/recovery-codes').set(bearer(me.token)).send({ code: await freshCode(me.userId, on.secret) });
    expect(fresh.status).toBe(200);
    expect(fresh.body.data.recovery_codes).toHaveLength(10);
    expect(outbox.some((m) => m.to === me.email && m.subject === msg('mail.factor_regenerated_subject'))).toBe(true);
    // A challenge is minted here rather than taken from a sign-in: since the owner's decision of 2026-12-24 a sign-in never issues one, and the
    // endpoint it feeds is kept and still has to refuse a replaced code.
    const token = await issueChallenge('clinic', { user_id: me.userId, organization_id: ctx.organizationId, purpose: 'code' });
    const oldCode = await request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token, recovery_code: on.recoveryCodes[0] });
    expect(oldCode.status).toBe(401);
    const newCode = await request(app).post('/api/v1/auth/factor/verify').send({ challenge_token: token, recovery_code: fresh.body.data.recovery_codes[0] });
    expect(newCode.status).toBe(200);
    await authRepository.clearLoginFailures(me.userId);

    // Turning off needs a current code and is e-mailed.
    expect((await request(app).delete('/api/v1/users/me/factor').set(bearer(me.token)).send({ code: '000000' })).status).toBe(401);
    const off = await request(app).delete('/api/v1/users/me/factor').set(bearer(me.token)).send({ code: await freshCode(me.userId, on.secret) });
    expect(off.status).toBe(204);
    expect(outbox.some((m) => m.to === me.email && m.subject === msg('mail.factor_disabled_subject'))).toBe(true);
    expect((await factor(me.token)).body.data.enrolled).toBe(false);
  });

  /**
   * #694 inverted: this refused the removal with 403 `mfa_required` while the organisation required a factor of everyone. Nothing is required any more -
   * the profile decides before the organisation's setting - so the removal goes through even with the setting on, which is what this proves now. The
   * refusal's own code stays in the service for a reversal.
   */
  it('lets a person turn it off even where the organisation asks everyone to keep one (#694)', async () => {
    const me = await createUserWithRoles(app, ctx, ['receptionist']);
    const on = await turnOn(me.token);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: true } });
    try {
      const res = await request(app).delete('/api/v1/users/me/factor').set(bearer(me.token)).send({ code: await freshCode(me.userId, on.secret) });
      expect(res.status).toBe(204);
      expect((await factor(me.token)).body.data).toMatchObject({ enrolled: false, required: false });
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { mfa_required_for_all: false } });
    }
  });

  it('keeps the secret and recovery codes out of every audit entry and the users list', async () => {
    const me = await createUserWithRoles(app, ctx, ['assistant']);
    await turnOn(me.token);
    const entry = await waitForAudit({ organization_id: ctx.organizationId, entity_id: me.userId, description: 'factor.enrol' });
    expect(JSON.stringify(entry.changes)).not.toMatch(/secret|recovery_codes|totp/i);
    const list = await request(app).get('/api/v1/users').set(bearer(admin.token));
    const row = list.body.data.find((u: { id: string }) => u.id === me.userId);
    expect(row.mfa_enrolled_at).toEqual(expect.any(String));
    for (const hidden of ['totp_secret', 'totp_last_step', 'recovery_codes']) expect(row[hidden]).toBeUndefined();
  });
});

describe('the organisation setting', () => {
  it('lets the Owner require a second factor of everyone, and nobody else', async () => {
    const reception = await createUserWithRoles(app, ctx, ['receptionist']);
    const refused = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(reception.token)).send({ mfa_required_for_all: true });
    expect(refused.status).toBe(403);

    const on = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(admin.token)).send({ mfa_required_for_all: true });
    expect(on.status).toBe(200);
    expect(on.body.data.mfa_required_for_all).toBe(true);
    // #694 inverted: this asserted `required: true` for a member of a clinic that asks everyone for a factor. The setting still stores and still
    // travels - the line above is unchanged - but `isRequired` answers from the profile first, and the profile says there is no second factor.
    expect((await factor(reception.token)).body.data.required).toBe(false);
    const off = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(admin.token)).send({ mfa_required_for_all: false });
    expect(off.body.data.mfa_required_for_all).toBe(false);
    expect((await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(admin.token)).send({ mfa_required_for_all: 'maybe' })).status).toBe(400);
  });
});

describe('an administrator resets another member', () => {
  it('Users Write clears the factor, e-mails the user and audits it; never one\'s own, never without the grant', async () => {
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    await enrolFactor(doctor.userId);

    const reception = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await resetOf(reception.token, doctor.userId)).status).toBe(403);
    const own = await resetOf(admin.token, admin.userId);
    expect(own.status).toBe(403);
    expect(own.body.message).toBe(msg('errors.cannot_reset_own_factor'));

    const res = await resetOf(admin.token, doctor.userId);
    expect(res.status).toBe(204);
    expect(await factorOf(doctor.userId)).toMatchObject({
      mfa_enrolled_at: null,
      totp_secret: null,
      recovery_codes: null,
    });
    expect(outbox.some((m) => m.to === doctor.email && m.subject === msg('mail.factor_reset_subject'))).toBe(true);
    const entry = await waitForAudit({ organization_id: ctx.organizationId, entity_id: doctor.userId, description: 'factor.reset' });
    expect(entry.user_id).toBe(admin.userId);
    // Signing in no longer needs a code.
    expect((await request(app).post('/api/v1/auth/login').send({ email: doctor.email, password: ADMIN_PASSWORD })).body.data.token).toEqual(expect.any(String));
  });

  it('cannot reach another clinic\'s user', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Clinic B', email: 'b@test.clinic', phone: '+966500000001' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'MAINB', is_main: true } });
    const roles = await provisionRoles(other.id);
    const userB = await prisma.user.create({
      data: {
        organization_id: other.id,
        branch_id: branch.id,
        email: 'doctor-b@test.clinic',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'B',
        last_name: 'Doctor',
        user_roles: { create: [{ role_id: roles.doctor }] },
      },
    });
    await enrolFactor(userB.id);

    const res = await resetOf(admin.token, userB.id);
    expect(res.status).toBe(404);
    expect((await factorOf(userB.id)).mfa_enrolled_at).not.toBeNull();
  });
});

describe('the console resets a clinic user', () => {
  let support: PlatformSessionInfo;
  let viewer: PlatformSessionInfo;

  beforeAll(async () => {
    support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    await stepUp(app, support);
    viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
    await stepUp(app, viewer);
  });

  const consoleReset = (session: PlatformSessionInfo, userId: string, reason: string | null = 'Phone lost, identity checked by video call') =>
    request(app).post(`${PLATFORM_API}/tenants/${ctx.organizationId}/users/${userId}/factor-reset`).set(platformBearer(session.token)).send(reason === null ? {} : { reason });

  it('needs the permission, a reason and a fresh code; clears the factor; leaves both audit entries', async () => {
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    await enrolFactor(doctor.userId);

    expect((await consoleReset(viewer, doctor.userId)).status).toBe(403);
    expect((await consoleReset(support, doctor.userId, null)).status).toBe(400);
    expect((await consoleReset(support, '00000000-0000-4000-8000-000000000000')).status).toBe(404);

    const res = await consoleReset(support, doctor.userId);
    expect(res.status).toBe(200);
    expect((await factorOf(doctor.userId)).mfa_enrolled_at).toBeNull();
    expect(outbox.some((m) => m.to === doctor.email && m.subject === msg('mail.factor_reset_subject'))).toBe(true);

    await settle();
    const platform = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'staff.factor_reset', target_id: doctor.userId }, orderBy: { created_at: 'desc' } });
    expect(platform).toMatchObject({ organization_id: ctx.organizationId, outcome: 'success', reason: 'Phone lost, identity checked by video call' });
    const clinic = await waitForAudit({ organization_id: ctx.organizationId, entity_id: doctor.userId, description: 'factor.reset' });
    expect(clinic.impersonator_id).toBe(platform.platform_admin_id);
    expect(clinic.user_id).toBeNull();
  });

  it('refuses a user of another clinic under this clinic\'s address', async () => {
    const other = await prisma.organization.findFirstOrThrow({ where: { name: 'Clinic B' } });
    const userB = await prisma.user.findFirstOrThrow({ where: { organization_id: other.id } });
    const res = await consoleReset(support, userB.id);
    expect(res.status).toBe(404);
  });
});
