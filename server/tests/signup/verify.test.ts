import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { freshPow } from '../setup/pow';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { outbox } from '../../src/shared/mailer';
import * as tenantService from '../../src/modules/platform-tenant/platform-tenant.service';
import * as signupService from '../../src/modules/signup/signup.service';

/** 031 (MVP v1.26 §26 G21; research R10–R12): opening the link provisions a trial clinic and signs the Owner in. */
const API = '/api/public';
const setEnforcement = (value: boolean) => Object.assign(env as unknown as Record<string, boolean>, { MFA_ENFORCE_PRIVILEGED: value });

const body = (over: Record<string, unknown> = {}) => ({
  clinic_name: 'Bright Smile Dental', clinic_name_ar: null, first_name: 'Huda', last_name: 'Saleh', email: 'huda@brightsmile.test', phone: '0503334455',
  password: 'Clinic-Pass9', country: 'SA', city: 'Riyadh', specialty: 'periodontics', terms_version: env.TERMS_VERSION, accept_terms: true, language: 'en', ...over,
});

/** Signs up and returns the token from the e-mailed link. */
const signUpAndGetToken = async (over: Record<string, unknown> = {}) => {
  outbox.length = 0;
  const res = await request(app).post(`${API}/signup`).send({ ...body(over), pow: await freshPow(app) });
  expect(res.body.data).toEqual({ status: 'check_email' });
  const link = outbox.at(-1)!.text.match(/token=([\w-]+)/);
  return link![1];
};

describe('POST /api/public/signup/verify', () => {
  beforeAll(async () => {
    await resetDb();
    await seedRegistry();
    await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', is_public: true, limits: { users: 10, providers: 5, branches: 1 }, module_keys: ['core.patients', 'core.scheduling', 'dental.chart', 'dental.perio'] } });
  });
  afterEach(() => setEnforcement(false));
  afterAll(disconnectDb);

  it('provisions a trialing dental clinic with the chosen specialty and signs the Owner in', async () => {
    const token = await signUpAndGetToken();
    outbox.length = 0;
    const res = await request(app).post(`${API}/signup/verify`).send({ token });
    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data.user).toMatchObject({ email: 'huda@brightsmile.test', first_name: 'Huda' });
    expect(res.body.data).not.toHaveProperty('refreshToken');
    expect((res.headers['set-cookie'] as unknown as string[]).some((c) => c.startsWith('clinic_rt='))).toBe(true);

    const org = await prisma.organization.findFirstOrThrow({ where: { name: 'Bright Smile Dental' }, include: { plan: true } });
    expect(org).toMatchObject({ status: 'trialing', type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en' });
    expect(org.signup_at).not.toBeNull();
    expect(org.trial_ends_at).not.toBeNull();
    expect(org.plan.code).toBe('clinic');
    expect(org.slug).toMatch(/^bright-smile-dental/);
    const specialties = await prisma.organizationSpecialty.findMany({ where: { organization_id: org.id }, include: { specialty: true } });
    expect(specialties.find((s) => s.is_primary)?.specialty.slug).toBe('periodontics');
    expect(await prisma.branch.count({ where: { organization_id: org.id } })).toBe(1);
    expect(await prisma.messageTemplate.count({ where: { organization_id: org.id } })).toBeGreaterThan(0);
    const history = await prisma.organizationStatusChange.findFirstOrThrow({ where: { organization_id: org.id } });
    expect(history).toMatchObject({ reason: 'Created by self-service sign-up', platform_admin_id: null, to_status: 'trialing' });

    const lead = await prisma.lead.findFirstOrThrow({ where: { organization_id: org.id } });
    expect(lead).toMatchObject({ source: 'trial', status: 'trial', email_normalized: 'huda@brightsmile.test' });
    // Live walk 2026-10-20: the required mobile and city were asked and then dropped — the clinic had no phone (its
    // messages' {{branch_phone}} stayed empty and manual sends were blocked) and the trial's lead had no number to call.
    expect(await prisma.branch.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ phone: '+966503334455', city: 'Riyadh' });
    expect(await prisma.user.findFirstOrThrow({ where: { email: 'huda@brightsmile.test' } })).toMatchObject({ phone: '+966503334455' });
    expect(lead.phone_e164).toBe('+966503334455');
    expect(await prisma.pendingSignup.count({ where: { email_normalized: 'huda@brightsmile.test' } })).toBe(0);
    expect(outbox.some((m) => m.to === 'huda@brightsmile.test' && /reset-password/.test(m.text))).toBe(false);
  });

  it('answers already_verified for the same link and refuses an unknown one', async () => {
    const token = await signUpAndGetToken({ email: 'second@clinic.test', clinic_name: 'Second Clinic' });
    expect((await request(app).post(`${API}/signup/verify`).send({ token })).status).toBe(200);
    const again = await request(app).post(`${API}/signup/verify`).send({ token });
    expect(again.body.data).toEqual({ status: 'already_verified' });
    const unknown = await request(app).post(`${API}/signup/verify`).send({ token: 'z'.repeat(43) });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.map((e: { field: string }) => e.field)).toEqual(['token']);
  });

  // 079 WP-24 T138-01: the link expires, the sign-up does not. Two states, not one: "expired, ask for a new link" and "this
  // was never a link" read differently, and the late return resumes from the row with what the person already entered.
  it('tells a late return that the link expired, keeps the sign-up, and resumes it from a new link', async () => {
    const token = await signUpAndGetToken({ email: 'late@clinic.test', clinic_name: 'Late Clinic' });
    await prisma.pendingSignup.update({ where: { email_normalized: 'late@clinic.test' }, data: { expires_at: new Date(Date.now() - 1000) } });

    const expired = await request(app).post(`${API}/signup/verify`).send({ token });
    const never = await request(app).post(`${API}/signup/verify`).send({ token: 'z'.repeat(43) });
    expect(expired.status).toBe(400);
    expect(never.status).toBe(400);
    expect(expired.body.error.map((e: { field: string }) => e.field)).toEqual(['token']);
    expect(never.body.error.map((e: { field: string }) => e.field)).toEqual(['token']);
    // Distinguishable by the client and by a person: the late one says the sign-up survived, the other says the link is not one.
    expect(expired.body.error[0].message).not.toBe(never.body.error[0].message);
    // And the screen can branch on it without reading the wording: the refusal names itself (T138-02).
    expect(expired.body.error[0].code).toBe('signup_link_expired');
    expect(never.body.error[0].code).toBeUndefined();
    // Nothing was provisioned by the late attempt, and the row it came from is intact.
    expect(await prisma.organization.count({ where: { name: 'Late Clinic' } })).toBe(0);
    expect(await prisma.user.count({ where: { email: 'late@clinic.test' } })).toBe(0);
    expect(await prisma.pendingSignup.findUniqueOrThrow({ where: { email_normalized: 'late@clinic.test' } })).toMatchObject({
      clinic_name: 'Late Clinic', phone_e164: '+966503334455', city: 'Riyadh',
    });

    // The way back: `resend` with the same e-mail mints a new link for the same row, and the clinic is the one already entered.
    outbox.length = 0;
    // The route's own service call: this case is about the row and the link, and a public POST here spends the address budget
    // the cases after it also draw on.
    await signupService.resend('late@clinic.test');
    const fresh = outbox.at(-1)!.text.match(/token=([\w-]+)/)![1];
    // The resume itself through the service: the two HTTP refusals above are what this case is about, and a third public POST
    // here would spend the address budget the cases after it also draw on (20 an hour, and this file is close to it).
    await signupService.verify(fresh, { user_agent: 'jest', ip_address: '127.0.0.1' }, { ip_address: '127.0.0.1', user_agent: 'jest' });
    const org = await prisma.organization.findFirstOrThrow({ where: { name: 'Late Clinic' } });
    expect(await prisma.branch.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ phone: '+966503334455', city: 'Riyadh' });
    expect(await prisma.pendingSignup.count({ where: { email_normalized: 'late@clinic.test' } })).toBe(0);
  });

  it('signs the new Owner straight in, even with enforcement on, because no profile asks for a second factor', async () => {
    // Inverted, not deleted: this case asserted the set-up step for a new Owner on a hosted build. The owner removed the second factor from every
    // profile on 2026-12-24, so what a new Owner gets now is the session itself - and a change that quietly puts the step back fails here.
    setEnforcement(true);
    const token = await signUpAndGetToken({ email: 'owner-mfa@clinic.test', clinic_name: 'Factor Clinic' });
    const res = await request(app).post(`${API}/signup/verify`).send({ token });
    expect(res.status).toBe(200);
    expect(res.body.data).not.toHaveProperty('challenge');
    expect(res.body.data.token).toEqual(expect.any(String));
  });

  // 049 (MVP v1.47 §5 SR2, SR8; §26 G21): "Do you also treat patients?" — kept on the pending sign-up, then the Owner is created a
  // provider; the new clinic starts with its default fees not set and its billing settings unconfirmed (its *Finish setup* list).
  it('creates the Owner a provider when they said they treat patients, and the clinic starts not set up', async () => {
    const token = await signUpAndGetToken({ email: 'solo@clinic.test', clinic_name: 'Solo Doctor', owner_is_provider: true });
    expect((await prisma.pendingSignup.findUniqueOrThrow({ where: { email_normalized: 'solo@clinic.test' } })).owner_is_provider).toBe(true);
    expect((await request(app).post(`${API}/signup/verify`).send({ token })).status).toBe(200);
    expect((await prisma.user.findFirstOrThrow({ where: { email: 'solo@clinic.test' } })).is_provider).toBe(true);
    const org = await prisma.organization.findFirstOrThrow({ where: { name: 'Solo Doctor' } });
    expect(org).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null });
  });

  it('creates the Owner without *Is provider* when they said no (or an older page did not ask), and refuses a non-yes/no answer', async () => {
    const no = await signUpAndGetToken({ email: 'manager@clinic.test', clinic_name: 'Managed Clinic', owner_is_provider: false });
    expect((await request(app).post(`${API}/signup/verify`).send({ token: no })).status).toBe(200);
    expect((await prisma.user.findFirstOrThrow({ where: { email: 'manager@clinic.test' } })).is_provider).toBe(false);

    const refused = await request(app).post(`${API}/signup`).send({ ...body({ email: 'maybe@clinic.test', clinic_name: 'Maybe Clinic', owner_is_provider: 'yes' }), pow: await freshPow(app) });
    expect(refused.status).toBe(400);
    expect((refused.body.error as { field: string }[]).map((e) => e.field)).toContain('owner_is_provider');
  });

  it('makes a non-dental specialty a general clinic', async () => {
    await prisma.specialty.update({ where: { slug: 'dermatology' }, data: { status: 'partial' } });
    const token = await signUpAndGetToken({ email: 'skin@clinic.test', clinic_name: 'Skin Care', specialty: 'dermatology' });
    await request(app).post(`${API}/signup/verify`).send({ token });
    expect((await prisma.organization.findFirstOrThrow({ where: { name: 'Skin Care' } })).type).toBe('clinic');
  });

  it('leaves nothing behind when provisioning fails', async () => {
    const token = await signUpAndGetToken({ email: 'fail@clinic.test', clinic_name: 'Fail Clinic' });
    const spy = jest.spyOn(tenantService, 'provisionTenant').mockRejectedValueOnce(new Error('boom'));
    const res = await request(app).post(`${API}/signup/verify`).send({ token });
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.reference).toEqual(expect.any(String));
    expect(await prisma.organization.count({ where: { name: 'Fail Clinic' } })).toBe(0);
    expect(await prisma.pendingSignup.count({ where: { email_normalized: 'fail@clinic.test' } })).toBe(1);
  });
});
