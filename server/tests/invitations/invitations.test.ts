import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { env, capabilitiesOf } from '../../src/config/env';
import * as mfaService from '../../src/modules/mfa/mfa.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { useLimits } from '../limits/helpers';
import { outbox } from '../../src/shared/mailer';

/** 031 (MVP v1.26 §6 rule 25; contracts/clinic-api.md *Staff invitations*, public-api.md *POST /invitations/accept*). */
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });
const PASSWORD = 'Joined-Clinic7';

describe('staff invitations', () => {
  let ctx: SeededContext;
  let token: string;

  const invite = (body: Record<string, unknown>) =>
    request(app).post('/api/v1/users/invitations').set(bearer(token)).send({ first_name: 'Rana', last_name: 'Saleh', role_ids: [ctx.roles.receptionist], ...body });
  const linkFor = (email: string) => {
    const mail = [...outbox].reverse().find((m) => m.to === email);
    return mail?.text.match(/\/invite\?token=([\w-]+)/)?.[1] ?? null;
  };
  const accept = (inviteToken: string, password = PASSWORD) => request(app).post('/api/public/invitations/accept').send({ token: inviteToken, password });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'ar', name_ar: 'عيادة الاختبار' } });
    token = await loginAs(app);
  });
  afterEach(() => setEnforcement(false));
  afterAll(disconnectDb);

  // Finish plan D2 (SEC-06): only the API call moved to the query string - a link already e-mailed (`/invite?token=`) still opens the same page.
  it('the e-mailed link is still /invite?token=<token> (the client page), and that token works with the lookup in the query', async () => {
    outbox.length = 0;
    expect((await invite({ email: 'link-check@clinic.test' })).status).toBe(201);
    const mail = [...outbox].reverse().find((m) => m.to === 'link-check@clinic.test');
    expect(mail?.text).toMatch(/https?:\/\/[^\s]+\/invite\?token=[\w-]{20,}/);
    const linked = linkFor('link-check@clinic.test') as string;
    const info = await request(app).get('/api/public/invitations').query({ token: linked });
    expect(info.status).toBe(200);
    expect(info.body.data).toMatchObject({ existing_account: false });
    // the old path form is gone - it would put the token in the access log
    expect((await request(app).get(`/api/public/invitations/${linked}`)).status).toBe(404);
  });

  it('creates an invited user with roles and the provider flag, and e-mails a link in the clinic language', async () => {
    outbox.length = 0;
    const res = await invite({ email: 'Rana@Clinic.test', is_provider: true });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: 'rana@clinic.test', status: 'invited', is_provider: true });
    expect(res.body.data.roles.map((r: { slug: string }) => r.slug)).toEqual(['receptionist']);
    const mail = outbox.find((m) => m.to === 'rana@clinic.test');
    expect(mail?.subject).toContain('عيادة الاختبار');
    expect(linkFor('rana@clinic.test')).toMatch(/^[\w-]{40,}$/);
    await waitForAudit({ entity_id: res.body.data.id, action: 'create', description: 'invite' });
  });

  it('refuses an e-mail any user already has, and an invited user cannot sign in', async () => {
    expect((await invite({ email: 'rana@clinic.test' })).status).toBe(409);
    // Nobody holds the invited user's password (401) — and even the right one is refused like an inactive account.
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'rana@clinic.test', password: PASSWORD })).status).toBe(401);
    const probe = await invite({ email: 'probe@clinic.test' });
    // 035: the password is the person's (the identity made with the invited membership).
    const { identity_id } = await prisma.user.findUniqueOrThrow({ where: { id: probe.body.data.id }, select: { identity_id: true } });
    await prisma.identity.update({ where: { id: identity_id }, data: { password_hash: await bcrypt.hash(PASSWORD, 4) } });
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'probe@clinic.test', password: PASSWORD })).status).toBe(403);
  });

  it('accepts once: the password is set, the user is active and signed in', async () => {
    const link = linkFor('rana@clinic.test')!;
    const weak = await accept(link, 'password');
    expect(weak.status).toBe(400);
    expect(weak.body.error.map((e: { field: string }) => e.field)).toContain('password');

    const res = await accept(link);
    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data).not.toHaveProperty('refreshToken');
    expect((res.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('clinic_rt='))).toBe(true);
    const user = await prisma.user.findFirstOrThrow({ where: { email: 'rana@clinic.test' } });
    expect(user.status).toBe('active');
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'rana@clinic.test', password: PASSWORD })).status).toBe(200);
    await waitForAudit({ entity_id: user.id, description: 'invite_accept' });

    const again = await accept(link);
    expect(again.status).toBe(400);
    expect(again.body.error.map((e: { field: string }) => e.field)).toEqual(['token']);
  });

  it('sends a new link that replaces the old one, only for a user still invited', async () => {
    const res = await invite({ email: 'omar@clinic.test' });
    const old = linkFor('omar@clinic.test')!;
    const resend = await request(app).post(`/api/v1/users/${res.body.data.id}/invitation`).set(bearer(token));
    expect(resend.status).toBe(200);
    expect(resend.body.data).toEqual({ status: 'sent' });
    const fresh = linkFor('omar@clinic.test')!;
    expect(fresh).not.toBe(old);
    expect((await accept(old)).status).toBe(400);
    await waitForAudit({ entity_id: res.body.data.id, description: 'invite_resend' });

    const active = await prisma.user.findFirstOrThrow({ where: { email: 'rana@clinic.test' } });
    expect((await request(app).post(`/api/v1/users/${active.id}/invitation`).set(bearer(token))).status).toBe(409);
  });

  it('kills the link when the invited user is deactivated', async () => {
    const res = await invite({ email: 'late@clinic.test' });
    const link = linkFor('late@clinic.test')!;
    expect((await request(app).put(`/api/v1/users/${res.body.data.id}`).set(bearer(token)).send({ status: 'inactive' })).status).toBe(200);
    expect((await accept(link)).status).toBe(400);
  });

  it('never lets invited be set by hand', async () => {
    const active = await prisma.user.findFirstOrThrow({ where: { email: 'rana@clinic.test' } });
    expect((await request(app).put(`/api/v1/users/${active.id}`).set(bearer(token)).send({ status: 'invited' })).status).toBe(400);
  });

  it('counts an invitation against the plan users limit', async () => {
    const seats = await prisma.user.count({ where: { organization_id: ctx.organizationId, status: { in: ['active', 'invited'] } } });
    await useLimits(ctx.organizationId, { users: seats + 1 });
    expect((await invite({ email: 'one-more@clinic.test' })).status).toBe(201);
    const over = await invite({ email: 'too-many@clinic.test' });
    expect(over.status).toBe(403);
    expect(over.body.error).toMatchObject({ code: 'plan_limit_reached' });
    expect(await prisma.user.count({ where: { email: 'too-many@clinic.test' } })).toBe(0);
  });

  /**
   * #694 inverted: this case expected `{ challenge: 'factor_setup', challenge_token }` after an invitation was accepted, because the sign-in that ends
   * an invitation asked for the second step. With the capability off it signs the person in - so the HTTP case below is the shipped behaviour, and the
   * challenge is kept reachable at the service boundary with a literal capability, which is what `challengeKind` and `signInAfterPasswordSet` now take.
   * On a reversal the HTTP-level case would have to be written again; this pair is what covers the flow until then.
   */
  it('signs an invited Admin in with no second step, and still answers a challenge when the profile asks for one', async () => {
    await useLimits(ctx.organizationId, {});
    await invite({ email: 'admin2@clinic.test', role_ids: [ctx.roles.admin] });
    const res = await accept(linkFor('admin2@clinic.test')!);
    expect(res.status).toBe(200);
    expect(res.body.data.challenge).toBeUndefined();
    expect(res.body.data.challenge_token).toBeUndefined();
    // The clinic realm's session carries `token` (the platform realm's carries `access_token`); the point is that a session came back at all.
    expect(typeof res.body.data.token).toBe('string');

    // What a reversal turns back on, asked of the function that decides it: with the capability the profile used to have, an invited Admin who has no
    // factor yet must set one up before a session exists. Asked here rather than through the route because the route no longer carries a capability -
    // so on a reversal the HTTP-level case above would have to be written again, and this is the coverage the flow keeps until then.
    await invite({ email: 'admin3@clinic.test', role_ids: [ctx.roles.admin] });
    const invitedAdmin = await prisma.user.findFirstOrThrow({ where: { email: 'admin3@clinic.test' } });
    // The capability alone is not enough: `isRequired` reads `MFA_ENFORCE_PRIVILEGED` for the privileged-role rule, and the harness sets it false for
    // every jest run so the thousands of sign-ins that are not about the factor keep working. Both halves have to be asked for, as the product had them.
    setEnforcement(true);
    // The organisation context is not optional: `users` is FORCE RLS on `organization_id`, so `challengeKind`'s `findFactorUser` reads nobody without it
    // and answers null whatever the capability says. `mfa/sign-in.test.ts` wraps its own calls the same way.
    expect(await runAsOrganization(ctx.organizationId, () => mfaService.challengeKind(invitedAdmin.id, { ...capabilitiesOf(env), mfa: true }))).toBe('factor_setup');
    setEnforcement(false);
    expect(await runAsOrganization(ctx.organizationId, () => mfaService.challengeKind(invitedAdmin.id))).toBeNull();
  });

  it('is for Users Write holders only', async () => {
    const created = await prisma.user.findFirstOrThrow({ where: { email: 'rana@clinic.test' } });
    const receptionistToken = await loginAs(app, created.email, PASSWORD);
    expect((await request(app).post('/api/v1/users/invitations').set(bearer(receptionistToken)).send({ first_name: 'X', last_name: 'Y', email: 'x@clinic.test', role_ids: [ctx.roles.receptionist] })).status).toBe(403);
  });
});
