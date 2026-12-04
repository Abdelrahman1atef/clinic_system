import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation is one of the visit's services. `GET /encounters/:id/consultation`
 * answers its fee and where it is billed by the rules that build the visit's lines — the check-in invoice first (rule 29), else the
 * visit's own invoice — so the services list never shows it twice or at another price.
 */
describe('billing: the consultation among the visit\'s services (rule 35)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const consultationOf = async (encounterId: string, token = ctx.receptionist.token) => {
    const res = await get(token, `encounters/${encounterId}/consultation`);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  /** An open visit of a checked-in appointment of today (fixture doctor, new consultation 200), with its check-in invoice when asked. */
  const openVisit = async (o: { checkIn?: 'draft' | 'paid'; providerToken?: string; providerId?: string } = {}) => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-VC-${seq}`, first_name: 'Visit', last_name: `Fee${seq}`, phone: `+9665000083${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'checked_in', providerId: o.providerId });
    let checkInId: string | null = null;
    if (o.checkIn) {
      const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect(created.status).toBe(201);
      checkInId = created.body.data.invoice.id as string;
      if (o.checkIn === 'paid') {
        const issued = await post(ctx.receptionist.token, `invoices/${checkInId}/issue`);
        expect((await post(ctx.receptionist.token, `invoices/${checkInId}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' })).status).toBe(201);
      }
    }
    const visit = await startVisit(app, o.providerToken ?? ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    return { encounterId: visit.id, checkInId };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { new_consultation_fee: 0, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('an open visit without a check-in invoice: to bill at completion, at the doctor\'s fee', async () => {
    const { encounterId } = await openVisit();
    expect(await consultationOf(encounterId)).toEqual({
      visit_category: 'new_consultation', fee: '200.00', amount: '200.00', state: 'pending', invoice: null, no_charge_reason: null, session: null,
    });
  });

  it('after completion: on the visit\'s own draft; a line removed by hand reads as not on the invoice', async () => {
    const { encounterId } = await openVisit();
    const done = await post(ctx.doctor.token, `encounters/${encounterId}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    expect(await consultationOf(encounterId)).toMatchObject({ state: 'visit_invoice', amount: '200.00', invoice: { id: invoiceId, status: 'draft' } });
    expect((await consultationOf(encounterId)).invoice.invoice_number).toBeNull(); // numbered when issued

    const line = await prisma.invoiceItem.findFirstOrThrow({ where: { invoice_id: invoiceId, line_kind: 'consultation' } });
    expect((await request(app).delete(`/api/v1/invoice-items/${line.id}`).set(bearer(ctx.accountant.token))).status).toBe(200);
    expect(await consultationOf(encounterId)).toMatchObject({ state: 'not_on_invoice', amount: '0.00', invoice: { id: invoiceId } });
  });

  it('a check-in invoice bills it — paid or not — and the visit never shows a second one', async () => {
    const draft = await openVisit({ checkIn: 'draft' });
    expect(await consultationOf(draft.encounterId)).toMatchObject({ state: 'check_in_invoice', amount: '200.00', invoice: { id: draft.checkInId, status: 'draft' } });

    const paid = await openVisit({ checkIn: 'paid' });
    expect(await consultationOf(paid.encounterId)).toMatchObject({ state: 'check_in_invoice', amount: '200.00', invoice: { id: paid.checkInId, status: 'paid' } });
    expect((await post(ctx.doctor.token, `encounters/${paid.encounterId}/complete`)).status).toBe(200);
    expect(await consultationOf(paid.encounterId)).toMatchObject({ state: 'check_in_invoice', invoice: { id: paid.checkInId } });
  });

  it.each(['draft', 'paid'] as const)('keeps the %s reception fee visible on the final service invoice without charging it twice', async (checkIn) => {
    const visit = await openVisit({ checkIn });
    expect((await post(ctx.doctor.token, `encounters/${visit.encounterId}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const done = await post(ctx.doctor.token, `encounters/${visit.encounterId}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    const detail = await request(app).get(`/api/v1/invoices/${invoiceId}`).set(bearer(ctx.accountant.token));
    expect(detail.status).toBe(200);
    expect(detail.body.data.consultation_invoice).toMatchObject({
      id: visit.checkInId, status: checkIn, patient_paid: checkIn === 'paid' ? expect.any(String) : '0.00',
    });
    expect(detail.body.data.items).toHaveLength(1);
    expect(detail.body.data.items[0].line_kind).not.toBe('consultation');
    const doctor = await request(app).get(`/api/v1/invoices/${invoiceId}`).set(bearer(ctx.doctor.token));
    expect(doctor.body.data.consultation_invoice).toMatchObject({ id: visit.checkInId, patient_paid: null });
    expect((await request(app).get(`/api/v1/invoices/${invoiceId}`).set(bearer(ctx.otherDoctor.token))).status).toBe(404);
  });

  it('no fee for the category reads as no fee; a recorded no-charge reason as not charged', async () => {
    const { encounterId } = await openVisit({ providerToken: ctx.otherDoctor.token, providerId: ctx.otherDoctor.id });
    expect(await consultationOf(encounterId)).toMatchObject({ fee: '0.00', amount: '0.00', state: 'no_fee', invoice: null });
    await prisma.encounter.update({ where: { id: encounterId }, data: { no_charge_reason: 'waived', no_charge_note: 'Goodwill' } });
    expect(await consultationOf(encounterId)).toMatchObject({ state: 'no_charge', no_charge_reason: 'waived', amount: '0.00' });
  });

  it('a doctor reads their own visits only (another doctor\'s answers 404); an unknown visit is 404', async () => {
    const own = await openVisit();
    expect((await get(ctx.doctor.token, `encounters/${own.encounterId}/consultation`)).status).toBe(200);
    const other = await openVisit({ providerToken: ctx.otherDoctor.token, providerId: ctx.otherDoctor.id });
    expect((await get(ctx.doctor.token, `encounters/${other.encounterId}/consultation`)).status).toBe(404);
    expect((await get(ctx.accountant.token, 'encounters/00000000-0000-4000-8000-000000000000/consultation')).status).toBe(404);
  });
});
