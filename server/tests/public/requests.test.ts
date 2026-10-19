import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { freshPow } from '../setup/pow';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import * as leadService from '../../src/modules/lead/lead.service';
import { outbox } from '../../src/shared/mailer';
import { createAdmin } from '../setup/platform';

/** 031 (MVP v1.26 §26 G15–G19; contracts/public-api.md): specialty and demo requests, unsubscribe. */
const API = '/api/public';

const specialtyBody = (over: Record<string, unknown> = {}) => ({
  specialty: 'dermatology',
  name: 'Dr Sara Visitor',
  role: 'doctor',
  country: 'SA',
  city: 'Riyadh',
  phone: '0501112233',
  email: null,
  need: 'Photo comparisons of skin lesions',
  design_partner: true,
  consents: { contact: true, marketing: false, progress: true },
  language: 'ar',
  attribution: { utm: { source: 'newsletter' }, first_touch: { path: '/', specialty: 'dermatology' } },
  ...over,
});

const post = async (route: string, body: object) => request(app).post(`${API}/${route}`).send({ ...body, pow: await freshPow(app) });

describe('public requests', () => {
  beforeAll(async () => {
    await resetDb();
    await seedRegistry();
  });
  afterEach(() => {
    setLimitOverride('public-address', undefined);
    setLimitOverride('public-request-contact', undefined);
  });
  afterAll(disconnectDb);

  it('creates a lead from a specialty request with consents, attribution and the request', async () => {
    const res = await post('specialty-requests', specialtyBody());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'received' });
    const lead = await prisma.lead.findFirstOrThrow({ where: { phone_e164: '+966501112233' }, include: { requests: { include: { specialty: true } }, events: true } });
    expect(lead).toMatchObject({
      source: 'specialty_request',
      lawful_basis: 'own_request',
      contact_origin: 'public_site',
      consent_text_version: env.CONSENT_TEXT_VERSION,
      language: 'ar',
      country: 'SA',
    });
    expect(lead.contact_consent_at).not.toBeNull();
    expect(lead.progress_consent_at).not.toBeNull();
    expect(lead.marketing_consent_at).toBeNull();
    expect(lead.utm).toEqual({ source: 'newsletter' });
    expect(lead.requests).toHaveLength(1);
    expect(lead.requests[0]).toMatchObject({ design_partner_interest: true, notify_on_progress: true });
    expect(lead.requests[0].specialty?.slug).toBe('dermatology');
    expect(lead.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['created', 'note']));
  });

  it('never echoes what was typed', async () => {
    const res = await post('specialty-requests', specialtyBody({ phone: '0507770000', name: 'Echo Test' }));
    expect(JSON.stringify(res.body)).not.toMatch(/Echo Test|0507770000/);
  });

  it('answers already_listed for the same contact and specialty within 30 days', async () => {
    const res = await post('specialty-requests', specialtyBody());
    expect(res.body.data).toEqual({ status: 'already_listed' });
    expect(await prisma.lead.count({ where: { phone_e164: '+966501112233' } })).toBe(1);
  });

  it('accepts a specialty that is not in the registry as free text', async () => {
    const res = await post('specialty-requests', specialtyBody({ specialty: null, specialty_text: 'Sleep medicine', phone: '0509990000' }));
    expect(res.body.data).toEqual({ status: 'received' });
    const lead = await prisma.lead.findFirstOrThrow({ where: { phone_e164: '+966509990000' }, include: { requests: true } });
    expect(lead.requested_specialty_text).toBe('Sleep medicine');
    expect(lead.requests[0]).toMatchObject({ specialty_id: null, free_text: 'Sleep medicine' });
  });

  it('refuses an unknown or declined specialty slug, no contact and no consent — by field, without values', async () => {
    const unknown = await post('specialty-requests', specialtyBody({ specialty: 'no-such-thing', phone: '0501231231' }));
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.map((e: { field: string }) => e.field)).toEqual(['specialty']);
    const noContact = await post('specialty-requests', specialtyBody({ phone: null, email: null }));
    expect(noContact.status).toBe(400);
    expect(noContact.body.error.map((e: { field: string }) => e.field)).toContain('phone');
    const noConsent = await post('specialty-requests', specialtyBody({ phone: '0501234000', consents: { contact: false } }));
    expect(noConsent.body.error.map((e: { field: string }) => e.field)).toContain('consents.contact');
  });

  it('refuses a write without a solved puzzle', async () => {
    const res = await request(app).post(`${API}/specialty-requests`).send(specialtyBody({ phone: '0501231299' }));
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual([expect.objectContaining({ field: 'pow' })]);
  });

  it('limits one contact to a few requests a day', async () => {
    setLimitOverride('public-request-contact', 1);
    await post('specialty-requests', specialtyBody({ email: 'limit@visitor.test', phone: null }));
    const res = await post('specialty-requests', specialtyBody({ email: 'limit@visitor.test', phone: null }));
    expect(res.status).toBe(429);
  });

  it('creates a demo request lead with its preferred time and channel', async () => {
    const res = await post('demo-requests', {
      name: 'Dr Omar', clinic_name: 'Smile Clinic', role: 'owner', city: 'Jeddah', country: 'SA', phone: '0552223344', email: 'omar@smile.test',
      preferred_time: 'evening', channel: 'video', specialty: 'dentistry', consents: { contact: true, marketing: true }, language: 'en',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'received' });
    const lead = await prisma.lead.findFirstOrThrow({ where: { email_normalized: 'omar@smile.test' }, include: { demos: true } });
    expect(lead).toMatchObject({ source: 'demo_request', clinic_name: 'Smile Clinic', contact_origin: 'public_site' });
    expect(lead.marketing_consent_at).not.toBeNull();
    expect(lead.demos[0]).toMatchObject({ preferred_slot: 'evening', channel: 'video', status: 'requested' });
  });

  describe('unsubscribe link', () => {
    it('checks the token, withdraws marketing and progress, and records a consent event', async () => {
      const lead = await prisma.lead.findFirstOrThrow({ where: { email_normalized: 'omar@smile.test' } });
      const token = leadService.unsubscribeToken(lead.id);
      expect((await request(app).get(`${API}/unsubscribe`).query({ token })).body.data).toEqual({ status: 'valid' });
      const res = await request(app).post(`${API}/unsubscribe`).send({ token });
      expect(res.status).toBe(200);
      const after = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { events: true } });
      expect(after.marketing_consent_withdrawn_at).not.toBeNull();
      expect(after.marketing_consent_at).not.toBeNull();
      expect(after.events.some((e) => e.kind === 'consent')).toBe(true);
    });

    it('refuses a tampered token', async () => {
      const lead = await prisma.lead.findFirstOrThrow({ where: { email_normalized: 'omar@smile.test' } });
      const token = `${leadService.unsubscribeToken(lead.id).slice(0, -2)}xx`;
      expect((await request(app).get(`${API}/unsubscribe`).query({ token })).body.data).toEqual({ status: 'invalid' });
      expect((await request(app).post(`${API}/unsubscribe`).send({ token })).status).toBe(400);
    });

    it('ends every progress e-mail with the link', async () => {
      const admin = await createAdmin();
      const dermatology = await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dermatology' } });
      await prisma.specialty.update({ where: { id: dermatology.id }, data: { status: 'beta' } });
      await prisma.lead.updateMany({ where: { phone_e164: '+966501112233' }, data: { email: 'sara@visitor.test', email_normalized: 'sara@visitor.test' } });
      outbox.length = 0;
      expect((await leadService.notifyRequesters(dermatology.id, admin.id)).sent).toBeGreaterThanOrEqual(1);
      expect(outbox.length).toBeGreaterThanOrEqual(1);
      for (const mail of outbox) expect(mail.text).toMatch(/\/unsubscribe\/\?token=[\w-]+\.[\w-]+/);
    });

    it('builds the link on the public site in the lead language', () => {
      expect(leadService.unsubscribeLink('00000000-0000-4000-8000-000000000001', 'en')).toMatch(new RegExp(`^${env.PUBLIC_SITE_URL}/en/unsubscribe/\\?token=`));
      expect(leadService.unsubscribeLink('00000000-0000-4000-8000-000000000001', 'ar')).toMatch(new RegExp(`^${env.PUBLIC_SITE_URL}/unsubscribe/\\?token=`));
    });
  });
});
