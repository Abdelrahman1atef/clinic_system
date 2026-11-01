import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 052 (MVP v1.50 §12 rule 19, §21 Billing 30; the found problem of the design brief): a visit whose invoice is issued (or partly
 * paid, paid, overdue) and not fully credited cannot be cancelled — 409 `encounter.has_issued_invoice` naming the invoice — until
 * that invoice is cancelled (no money moved) or refunded and credited in full. The check runs inside the cancel's transaction
 * (clinical-hooks `beforeEncounterCancel`): a refusal leaves the visit and its appointment as they were. A draft is still cancelled
 * with the visit. An *Issue* racing the cancel either wins (the cancel is refused) or waits and refuses the cancelled visit.
 */
describe('encounters: cancelling a billed visit (rule 19)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}, lang = 'en') =>
    request(app).post(`/api/v1/${url}`).set(bearer(token)).set('Accept-Language', lang).send(body);
  const cancel = (encounterId: string, lang = 'en') => post(ctx.doctor.token, `encounters/${encounterId}/cancel`, { reason: 'Opened on the wrong patient' }, lang);
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  /** An open visit with a 100 filling whose bill the doctor sent; the draft's id. */
  const sentVisit = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-CBV-${seq}`, first_name: 'Cancel', last_name: `Patient${seq}`, phone: `+9665000527${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const sent = await post(ctx.doctor.token, `encounters/${visit.id}/bill`, { bill_as: 'coverage' });
    expect(sent.status).toBe(201);
    return { id: visit.id, appointmentId: apt.id, invoiceId: sent.body.data.invoice.id as string };
  };

  const issue = async (invoiceId: string) => {
    const res = await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`);
    expect(res.status).toBe(200);
    return res.body.data as { invoice_number: string; patient_balance: string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('refuses while the invoice is issued (409, the number named in English and Arabic); nothing changes', async () => {
    const v = await sentVisit();
    const { invoice_number } = await issue(v.invoiceId);
    const res = await cancel(v.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('encounter.has_issued_invoice', { number: invoice_number }));
    expect(res.body.error).toEqual({ invoice_id: v.invoiceId, invoice_number });
    const arabic = await cancel(v.id, 'ar');
    expect(arabic.body.message).toBe(msgWith('encounter.has_issued_invoice', { number: invoice_number }, 'ar'));
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).status).toBe('in_progress');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: v.appointmentId } })).status).toBe('in_progress');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: v.invoiceId } })).status).toBe('issued');
  });

  it('allows the cancel once that invoice is cancelled (no money moved)', async () => {
    const v = await sentVisit();
    await issue(v.invoiceId);
    // Audit FIN-14 (D2): an issued invoice is no longer cancelled through the API - an older cancelled one is set directly.
    await prisma.invoice.update({ where: { id: v.invoiceId }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Visit opened by mistake' } });
    expect((await cancel(v.id)).status).toBe(200);
  });

  it('audit FIN-14 (D2): an issued invoice with no money moved is corrected in one go - a full credit note ends it fully credited and frees the visit', async () => {
    const v = await sentVisit();
    await issue(v.invoiceId);
    const total = (await prisma.invoice.findUniqueOrThrow({ where: { id: v.invoiceId } })).patient_total.toString();
    expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/cancel`, { reason: 'Visit opened by mistake' })).status).toBe(409);
    expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/credit-notes`, { reason: 'Visit opened by mistake', patient_amount: total })).status).toBe(201);
    expect((await cancel(v.id)).status).toBe(200);
  });

  it('refuses a paid invoice partly credited, allows it fully refunded and credited', async () => {
    const v = await sentVisit();
    const issued = await issue(v.invoiceId);
    const paid = await post(ctx.receptionist.token, `invoices/${v.invoiceId}/payments`, { amount: issued.patient_balance, payment_method: 'cash' });
    expect(paid.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/credit-notes`, { reason: 'Part', patient_amount: '15.00' })).status).toBe(201);
    expect((await cancel(v.id)).status).toBe(409);

    expect((await post(ctx.accountant.token, `payments/${paid.body.data.id}/refund`, { amount: issued.patient_balance, reason: 'Visit annulled' })).status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/credit-notes`, { reason: 'Visit annulled', patient_amount: '100.00' })).status).toBe(201);
    const res = await cancel(v.id);
    expect(res.status).toBe(200);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).status).toBe('cancelled');
  });

  it('still cancels a draft with the visit (rule 19 as before)', async () => {
    const v = await sentVisit();
    expect((await cancel(v.id)).status).toBe(200);
    expect(await prisma.invoice.findUniqueOrThrow({ where: { id: v.invoiceId } })).toMatchObject({ status: 'cancelled', cancellation_reason: 'visit cancelled' });
  });

  it('names a supplementary invoice that is issued too, after the first one was credited', async () => {
    const v = await sentVisit();
    const first = await issue(v.invoiceId);
    expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/credit-notes`, { reason: 'Wrong', patient_amount: first.patient_balance })).status).toBe(201);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).status).toBe(201);
    const extra = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' });
    expect(extra.body.data.supplementary).toBe(true);
    const second = await issue(extra.body.data.invoice.id);
    const res = await cancel(v.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ invoice_id: extra.body.data.invoice.id, invoice_number: second.invoice_number });
  });

  it('an issue racing the cancel: exactly one wins and the other is refused; never a cancelled visit with an issued invoice', async () => {
    for (let round = 0; round < 3; round += 1) {
      const v = await sentVisit();
      const [issued, cancelled] = await Promise.all([post(ctx.receptionist.token, `invoices/${v.invoiceId}/issue`), cancel(v.id)]);
      const visit = await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } });
      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: v.invoiceId } });
      if (issued.status === 200) {
        expect(cancelled.status).toBe(409);
        expect(cancelled.body.message).toBe(msgWith('encounter.has_issued_invoice', { number: invoice.invoice_number ?? '' }));
        expect(visit.status).toBe('in_progress');
      } else {
        expect(cancelled.status).toBe(200);
        expect(issued.status).toBe(409);
        expect(issued.body.message).toBe(msg('invoice.encounter_cancelled'));
        expect(visit.status).toBe('cancelled');
        expect(invoice.invoice_number).toBeNull();
      }
    }
  });
});
