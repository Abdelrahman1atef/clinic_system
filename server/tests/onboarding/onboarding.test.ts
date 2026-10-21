import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, createUserWithRoles, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedBranchServices } from '../../src/modules/service/service.service';
import { servicesReviewed } from '../../src/modules/onboarding/onboarding.service';
import { DEFAULT_SERVICES } from '../../src/modules/service/service.seed';

/** 031 (MVP v1.26 §26 G22–G23; contracts/clinic-api.md *Onboarding*). */
const API = '/api/v1/onboarding';

describe('onboarding checklist', () => {
  let ctx: SeededContext;
  let token: string;
  const doneOf = async () => {
    const res = await request(app).get(API).set(bearer(token));
    expect(res.status).toBe(200);
    return { body: res.body.data, done: Object.fromEntries(res.body.data.items.map((i: { key: string; done: boolean }) => [i.key, i.done])) };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { signup_at: new Date(Date.now() - 12 * 60 * 1000) } });
    await seedBranchServices(ctx.branchId, ctx.organizationId);
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('lists every item open for a fresh sign-up clinic, in order, each with its screen', async () => {
    const { body } = await doneOf();
    expect(body).toMatchObject({ hidden: false, first_appointment_at: null, minutes_to_first_appointment: null });
    expect(body.items.map((i: { key: string }) => i.key)).toEqual(['profile', 'hours', 'rooms', 'services', 'staff', 'billing', 'messaging', 'first_patient', 'first_appointment']);
    expect(body.items.every((i: { done: boolean }) => !i.done)).toBe(true);
    expect(body.items.find((i: { key: string }) => i.key === 'messaging')).toMatchObject({ required: false, path: '/admin/communication' });
    expect(body.items.find((i: { key: string }) => i.key === 'first_appointment')).toMatchObject({ required: true, path: '/appointments' });
  });

  it('refuses to hide while a required item is open', async () => {
    const res = await request(app).post(`${API}/hide`).set(bearer(token)).send({});
    expect(res.status).toBe(409);
  });

  it('is for Organization Read holders only', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await request(app).get(API).set(bearer(receptionist.token))).status).toBe(403);
    expect((await request(app).post(`${API}/hide`).set(bearer(receptionist.token)).send({})).status).toBe(403);
  });

  // Live walk 2026-10-21 (owner's report): an Owner who reviewed the default billing settings and pressed *Save* without
  // changing anything never saw *Billing settings* ticked — only a save that changed a value was recorded (G22 "a
  // recorded save").
  it('ticks billing settings when the defaults are saved unchanged', async () => {
    const current = (await request(app).get('/api/v1/billing-settings').set(bearer(token))).body.data;
    const { vat_rate, vat_exempt_citizens, default_new_consultation_fee, default_follow_up_fee, payment_terms_days } = current;
    const saved = await request(app).put('/api/v1/billing-settings').set(bearer(token))
      .send({ vat_rate, vat_exempt_citizens, default_new_consultation_fee, default_follow_up_fee, payment_terms_days });
    expect(saved.status).toBe(200);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'billing_settings' });
    expect((await doneOf()).done.billing).toBe(true);
  });

  it('ticks each item from the clinic data and records the first appointment once', async () => {
    // A receptionist now exists (previous test) — another staff member.
    let { done } = await doneOf();
    expect(done.staff).toBe(true);

    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '300000000000003' } });
    const { patient } = await seedBranchCalendar(ctx);
    const consultation = await prisma.service.findFirstOrThrow({ where: { branch_id: ctx.branchId, name: 'Consultation' } });
    expect((await request(app).put(`/api/v1/services/${consultation.id}`).set(bearer(token)).send({ default_price: 150 })).status).toBe(200);
    expect((await request(app).put('/api/v1/billing-settings').set(bearer(token)).send({ vat_rate: 5 })).status).toBe(200);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'billing_settings' });
    ({ done } = await doneOf());
    expect(done).toMatchObject({ profile: true, hours: true, rooms: true, services: true, billing: true, first_patient: true, first_appointment: false, messaging: false });

    const provider = await seedProvider(app, ctx);
    const date = nextDate(0);
    const book = (start_time: string) => request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patient.id, provider_id: provider.id, date, start_time });
    expect((await book('09:00')).status).toBe(201);
    const first = await doneOf();
    expect(first.done.first_appointment).toBe(true);
    expect(first.body.first_appointment_at).not.toBeNull();
    expect(first.body.minutes_to_first_appointment).toBeGreaterThanOrEqual(11);
    expect(first.body.minutes_to_first_appointment).toBeLessThanOrEqual(13);

    expect((await book('10:00')).status).toBe(201);
    expect((await doneOf()).body.first_appointment_at).toBe(first.body.first_appointment_at);
  });

  it('hides once the required items are done (messaging stays optional) and records it', async () => {
    const res = await request(app).post(`${API}/hide`).set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ hidden: true });
    expect((await doneOf()).body.hidden).toBe(true);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'organization', description: 'onboarding_hidden' });
  });

  it('counts only a clinic-owned service as reviewed', () => {
    expect(servicesReviewed(DEFAULT_SERVICES.map((s) => ({ name: s.name, default_price: String(s.default_price) })))).toBe(false);
    expect(servicesReviewed([{ name: 'Consultation', default_price: '120.00' }])).toBe(true);
    expect(servicesReviewed([{ name: 'Whitening', default_price: '100.00' }])).toBe(true);
  });
});
