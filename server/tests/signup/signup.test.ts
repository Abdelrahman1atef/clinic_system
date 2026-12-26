import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { freshPow } from '../setup/pow';
import { seedOrgBranchAdmin, ADMIN_EMAIL } from '../setup/auth';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { outbox } from '../../src/shared/mailer';
import { PENDING_RETENTION_DAYS, cleanupExpired, setSignupEnabled } from '../../src/modules/signup/signup.service';

/** 031 (MVP v1.26 §26 G21, G26; contracts/public-api.md *POST /signup*). */
const API = '/api/public';
export const signupBody = (over: Record<string, unknown> = {}) => ({
  clinic_name: 'Bright Smile Dental',
  clinic_name_ar: 'عيادة الابتسامة',
  first_name: 'Huda',
  last_name: 'Saleh',
  email: 'huda@brightsmile.test',
  phone: '0503334455',
  password: 'Clinic-Pass9',
  country: 'SA',
  city: 'Riyadh',
  specialty: 'periodontics',
  terms_version: env.TERMS_VERSION,
  accept_terms: true,
  language: 'en',
  ...over,
});

const signUp = async (over: Record<string, unknown> = {}) => request(app).post(`${API}/signup`).send({ ...signupBody(over), pow: await freshPow(app) });

describe('POST /api/public/signup', () => {
  beforeAll(async () => {
    await resetDb();
    await seedRegistry();
    await seedOrgBranchAdmin();
  });
  afterEach(() => setSignupEnabled(undefined));
  afterAll(disconnectDb);

  it('stores a pending sign-up and e-mails a single-use link', async () => {
    outbox.length = 0;
    const res = await signUp();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'check_email' });
    const pending = await prisma.pendingSignup.findUniqueOrThrow({ where: { email_normalized: 'huda@brightsmile.test' } });
    expect(pending).toMatchObject({ clinic_name: 'Bright Smile Dental', phone_e164: '+966503334455', country: 'SA', language: 'en', terms_version: env.TERMS_VERSION });
    expect(await bcrypt.compare('Clinic-Pass9', pending.password_hash)).toBe(true);
    expect(pending.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(pending.expires_at.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
    const mail = outbox.find((m) => m.to === 'huda@brightsmile.test');
    expect(mail?.text).toMatch(/\/signup\/verify\?token=[\w-]{40,}/);
    expect(mail?.text).not.toContain(pending.token_hash);
    expect(JSON.stringify(res.body)).not.toMatch(/huda|Bright Smile|0503334455/i);
  });

  it('replaces the pending sign-up when the same e-mail signs up again (the old link dies)', async () => {
    const before = await prisma.pendingSignup.findUniqueOrThrow({ where: { email_normalized: 'huda@brightsmile.test' } });
    await signUp({ clinic_name: 'Bright Smile Clinic' });
    const after = await prisma.pendingSignup.findUniqueOrThrow({ where: { email_normalized: 'huda@brightsmile.test' } });
    expect(after.token_hash).not.toBe(before.token_hash);
    expect(after.clinic_name).toBe('Bright Smile Clinic');
    expect(await prisma.pendingSignup.count()).toBe(1);
  });

  it('tells an existing user to sign in instead, and stores nothing', async () => {
    const res = await signUp({ email: ADMIN_EMAIL });
    expect(res.body.data).toEqual({ status: 'sign_in_instead' });
    expect(await prisma.pendingSignup.count({ where: { email_normalized: ADMIN_EMAIL } })).toBe(0);
  });

  it.each([
    ['a requested specialty', { specialty: 'dermatology' }, 'specialty'],
    ['an unknown specialty', { specialty: 'nope' }, 'specialty'],
    ['a weak password', { password: 'password' }, 'password'],
    ['a common password', { password: 'Password1' }, 'password'],
    ['a country outside the operating list', { country: 'US' }, 'country'],
    ['old terms', { terms_version: '2020-01-01' }, 'terms_version'],
    ['terms not accepted', { accept_terms: false }, 'accept_terms'],
  ])('refuses %s', async (_label, over, field) => {
    const res = await signUp({ ...over, email: `refused-${field}@x.test` });
    expect(res.status).toBe(400);
    expect(res.body.error.map((e: { field: string }) => e.field)).toContain(field);
  });

  it('asks for a new link without telling whether the e-mail is known', async () => {
    outbox.length = 0;
    const known = await request(app).post(`${API}/signup/resend`).send({ email: 'huda@brightsmile.test', pow: await freshPow(app) });
    const unknown = await request(app).post(`${API}/signup/resend`).send({ email: 'nobody@x.test', pow: await freshPow(app) });
    expect(known.body.data).toEqual({ status: 'check_email' });
    expect(unknown.body.data).toEqual({ status: 'check_email' });
    expect(outbox.filter((m) => m.to === 'huda@brightsmile.test')).toHaveLength(1);
    expect(outbox.filter((m) => m.to === 'nobody@x.test')).toHaveLength(0);
  });

  it('tells the page the current terms version', async () => {
    const res = await request(app).get(`${API}/signup`);
    expect(res.body.data).toEqual({ terms_version: env.TERMS_VERSION, link_hours: 24 });
  });

  // 079 WP-24 T138-01: the daily job's question is the retention clock, not the link. A link that ran out yesterday is a late
  // return, not litter - and one past the retention above is removed by the same run.
  it('keeps a pending sign-up past its link and removes it once the retention runs out', async () => {
    // Written straight to the row: the question here is what the job keeps, and a fourth sign-up from this address in the hour
    // would spend the route's own rate limit on it.
    await prisma.pendingSignup.create({
      data: {
        email_normalized: 'retained@x.test', clinic_name: 'Retained Clinic', owner_first_name: 'Late', owner_last_name: 'Return',
        phone_e164: '+966503334455', country: 'SA', city: 'Riyadh', specialty_id: (await prisma.specialty.findFirstOrThrow({ where: { slug: 'periodontics' } })).id,
        password_hash: 'x', terms_version: env.TERMS_VERSION, language: 'en', token_hash: 'retained-token-hash',
        expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
    });
    await cleanupExpired(new Date());
    expect(await prisma.pendingSignup.count({ where: { email_normalized: 'retained@x.test' } })).toBe(1);
    await cleanupExpired(new Date(Date.now() + (PENDING_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000));
    expect(await prisma.pendingSignup.count({ where: { email_normalized: 'retained@x.test' } })).toBe(0);
  });

  it('is off with SIGNUP_ENABLED=false', async () => {
    setSignupEnabled(false);
    expect((await request(app).get(`${API}/signup`)).status).toBe(404);
    expect((await signUp({ email: 'off@x.test' })).status).toBe(404);
    expect((await request(app).post(`${API}/signup/verify`).send({ token: 'x'.repeat(43) })).status).toBe(404);
  });
});
