import request from 'supertest';
import app from '../../src/app';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msgWith } from '../setup/i18n';
import { captureLogs, type LogCapture } from '../setup/log-capture';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Card {
  appointment: { id: string };
  consultation_fee?: string | null;
  fee_missing?: boolean;
}

/**
 * 049 (MVP v1.47 §5 SR2–SR6, §8 rules 22–23, §12 rules 14, 17, 27, 28, 35; owner request and decisions 2026-10-28): a consultation
 * fee **not set** (no fee of the provider's own and no clinic default chosen) is not 0. Only the actions that need it are refused —
 * 409 `setup_required` with the step, the provider and the screen that fixes it, nothing written — and a chosen 0 stays free.
 * On `master` these went through: an unset fee read as 0, so the visit opened free (the owner's report).
 */
describe('billing: an unset consultation fee refuses only the actions that need it (§5 SR4–SR5)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let logs: LogCapture | null = null;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const put = (token: string, url: string, body: Record<string, unknown>) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);
  const org = (data: { checkin_payment_required?: boolean; billing_confirmed_at?: Date | null; default_new_consultation_fee?: number | null; default_follow_up_fee?: number | null }) =>
    prisma.organization.update({ where: { id: ctx.organizationId }, data });

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-SET-${seq}`, first_name: 'Setup', last_name: `Gate${seq}`, phone: `+9665000094${String(seq).padStart(2, '0')}` },
    });
  };

  /** The refusal of §5 SR4 for the fixture doctor (no fee of their own, no clinic default). */
  const expectFeeRefusal = (res: request.Response, providerId = ctx.doctor.id) => {
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('setup.consultation_fee_not_set', { name: 'doctor User' }));
    expect(res.body.error).toEqual({ code: 'setup_required', item: 'consultation_fees', provider_id: providerId, path: `/admin/billing?provider=${providerId}` });
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // A clinic as a new one starts (§5 SR2): no default chosen, billing settings not confirmed. The fixture doctor has no fee of
    // their own (not set); the other doctor chose 0 for both (free on purpose).
    await org({ default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null, checkin_payment_required: true });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { new_consultation_fee: 0, follow_up_fee: 0 } });
  });
  afterEach(() => {
    logs?.restore();
    logs = null;
  });
  afterAll(disconnectDb);

  describe('while the clinic collects first (§8 rule 22)', () => {
    it('refuses the check-in of the doctor whose fee is not set, writing nothing, and logs it without ids', async () => {
      const capture = captureLogs();
      logs = capture;
      const apt = await createAppointment(ctx, { patientId: (await newPatient()).id });
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
      expectFeeRefusal(res);
      const after = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
      expect(after.status).toBe('scheduled');
      expect(after.check_in_time).toBeNull();
      const [line] = capture.events('setup.action_refused');
      expect(line).toMatchObject({ item: 'consultation_fees', route: expect.stringContaining('check-in') });
      expect(JSON.stringify(line)).not.toContain(ctx.doctor.id);
      expect(JSON.stringify(line)).not.toContain(apt.id);
    });

    it('refuses the walk-in check-in before its appointment is made (§8 rule 23)', async () => {
      const patient = await newPatient();
      const res = await post(ctx.receptionist.token, 'appointments/walk-in', { patient_id: patient.id, provider_id: ctx.doctor.id });
      expectFeeRefusal(res);
      expect(await prisma.appointment.count({ where: { patient_id: patient.id } })).toBe(0);
    });

    it('refuses the doctor\'s own walk-in visit (it was let through as 0)', async () => {
      const patient = await newPatient();
      const res = await post(ctx.doctor.token, 'encounters', { patient_id: patient.id, chief_complaint: 'Pain' });
      expectFeeRefusal(res);
      expect(await prisma.encounter.count({ where: { patient_id: patient.id } })).toBe(0);
    });

    it('refuses an early arrival even when the clinic does not collect first (§8 rule 28 pays first)', async () => {
      await org({ checkin_payment_required: false });
      try {
        const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, date: dayFromToday(2), startTime: '10:00' });
        expectFeeRefusal(await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`, { early: true }));
        expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).early_from_date).toBeNull();
      } finally {
        await org({ checkin_payment_required: true });
      }
    });

    it('checks in the doctor who chose 0 (free): nothing to pay, and no check-in invoice (422 no_consultation_fee)', async () => {
      const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, providerId: ctx.otherDoctor.id });
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('checked_in');
      const invoice = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect(invoice.status).toBe(422);
    });

    it('marks the board cards whose fee is not set (`fee_missing`, `consultation_fee: null`), not the free ones', async () => {
      const unset = await createAppointment(ctx, { patientId: (await newPatient()).id, startTime: '13:00' });
      const free = await createAppointment(ctx, { patientId: (await newPatient()).id, providerId: ctx.otherDoctor.id, startTime: '13:30' });
      const res = await get(ctx.receptionist.token, 'appointments/today');
      expect(res.status).toBe(200);
      const cards = res.body.data.cards as Card[];
      expect(cards.find((c) => c.appointment.id === unset.id)).toMatchObject({ consultation_fee: null, fee_missing: true });
      expect(cards.find((c) => c.appointment.id === free.id)).toMatchObject({ consultation_fee: '0.00', fee_missing: false });
    });

    it('answers the walk-in dialog\'s fee as null (not set), never "0.00"', async () => {
      const patient = await newPatient();
      const res = await request(app).get('/api/v1/appointments/visit-category').query({ patient_id: patient.id, provider_id: ctx.doctor.id }).set(bearer(ctx.receptionist.token));
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ consultation_fee: null, checkin_payment_required: true });
    });
  });

  it('refuses the check-in invoice of an appointment whose fee is not set (§12 rule 28)', async () => {
    const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, status: 'checked_in' });
    expectFeeRefusal(await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`));
    expect(await prisma.invoice.count({ where: { appointment_id: apt.id } })).toBe(0);
  });

  it('lets everything else through: a check-in while the clinic does not collect first', async () => {
    await org({ checkin_payment_required: false });
    try {
      const apt = await createAppointment(ctx, { patientId: (await newPatient()).id });
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('checked_in');
    } finally {
      await org({ checkin_payment_required: true });
    }
  });

  describe('a visit whose fee is not set (§12 rules 14, 17, 27, 35)', () => {
    beforeAll(() => org({ checkin_payment_required: false }));
    afterAll(() => org({ checkin_payment_required: true }));

    it('completes without a consultation line and without `free_follow_up` — *Not invoiced*; its consultation reads `fee_not_set`', async () => {
      const patient = await newPatient();
      const started = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Check' });
      await prisma.encounter.update({ where: { id: started.id }, data: { visit_category: 'follow_up' } });
      const consultation = await get(ctx.receptionist.token, `encounters/${started.id}/consultation`);
      expect(consultation.body.data).toMatchObject({ fee: null, amount: expect.any(String), state: 'fee_not_set', invoice: null });
      const done = await post(ctx.doctor.token, `encounters/${started.id}/complete`);
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ no_charge_reason: null, billing_state: { state: 'not_invoiced' } });
      expect(done.body.data.invoice_id).toBeUndefined();
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: started.id } })).no_charge_reason).toBeNull();
      expect((await get(ctx.receptionist.token, `encounters/${started.id}/consultation`)).body.data.state).toBe('fee_not_set');
    });

    it('refuses to issue its draft while the consultation is undecided; after the fee is chosen, *Refresh* adds the line and it issues', async () => {
      await org({ billing_confirmed_at: new Date() });
      const patient = await newPatient();
      const started = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Check' });
      expect((await post(ctx.doctor.token, `encounters/${started.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
      const done = await post(ctx.doctor.token, `encounters/${started.id}/complete`);
      const invoiceId = done.body.data.invoice_id as string;
      expect(invoiceId).toEqual(expect.any(String));
      expect(await prisma.invoiceItem.count({ where: { invoice_id: invoiceId, line_kind: 'consultation' } })).toBe(0);

      expectFeeRefusal(await post(ctx.accountant.token, `invoices/${invoiceId}/issue`));
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe('draft');

      expect((await put(ctx.ownerToken, `users/${ctx.doctor.id}/fees`, { new_consultation_fee: 120, follow_up_fee: 0 })).status).toBe(200);
      try {
        expect((await post(ctx.accountant.token, `invoices/${invoiceId}/refresh`)).status).toBe(200);
        expect(await prisma.invoiceItem.count({ where: { invoice_id: invoiceId, line_kind: 'consultation' } })).toBe(1);
        expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
      } finally {
        await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: null, follow_up_fee: null } });
      }
    });
  });

  it('refuses to issue any invoice before the billing settings were saved once; one *Save* confirms (§12 rule 17, §5 SR3)', async () => {
    await org({ billing_confirmed_at: null });
    const patient = await newPatient();
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Work', unit_price: 50 }] });
    expect(draft.status).toBe(201);
    const refused = await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toEqual({ code: 'setup_required', item: 'billing', path: '/admin/billing' });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: draft.body.data.id } })).status).toBe('draft');

    expect((await put(ctx.ownerToken, 'billing-settings', {})).status).toBe(200);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
  });

  it('refuses nothing for setup in a clinic without the billing module (§5 SR1, SR4)', async () => {
    await prisma.tenantFeatureOverride.create({
      data: { organization_id: ctx.organizationId, key: 'core.billing', enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
    });
    await entitlementService.bust(ctx.organizationId);
    try {
      const apt = await createAppointment(ctx, { patientId: (await newPatient()).id });
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('checked_in');
      expect((await post(ctx.doctor.token, 'encounters', { patient_id: (await newPatient()).id, chief_complaint: 'Pain' })).status).toBe(201);
    } finally {
      await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: ctx.organizationId, key: 'core.billing' } });
      await entitlementService.bust(ctx.organizationId);
    }
  });
});
