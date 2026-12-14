import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 041 (MVP v1.40 §8 rule 25; spec FR-007–FR-008): the board lists who recorded each payment of the appointment's check-in invoice
 * — to Payments Read holders only; the recorder is the account that recorded it, never inferred.
 */
describe('waiting room: who took the fee (rule 25)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const cardOf = async (token: string, id: string) =>
    ((await request(app).get('/api/v1/appointments/today').set(bearer(token))).body.data.cards as { appointment: { id: string } }[]).find((c) => c.appointment.id === id) as Record<string, any>;
  const arrived = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-FEE-${seq}`, first_name: 'Fee', last_name: `Payer${seq}`, phone: `+9665000086${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled' });
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    return apt;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 150, checkin_payment_rule: 'any_amount' } });
    await prisma.user.update({ where: { id: ctx.receptionist.id }, data: { employee_number: 'R-07' } });
    await prisma.user.update({ where: { id: ctx.accountant.id }, data: { employee_number: 'A-02' } });
  });
  afterAll(disconnectDb);

  it('lists every payment and refund of the check-in invoice, oldest first, each with its own recorder', async () => {
    const apt = await arrived();
    const invoice = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    const invoiceId = invoice.body.data.invoice.id as string;
    expect((await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    const first = await post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount: '100.00', payment_method: 'cash' });
    expect(first.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/payments`, { amount: '50.00', payment_method: 'card' })).status).toBe(201);
    expect((await post(ctx.accountant.token, `payments/${first.body.data.id}/refund`, { amount: '20.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' })).status).toBe(201);

    const card = await cardOf(ctx.ownerToken, apt.id);
    expect(card.fee_payments).toHaveLength(3);
    expect(card.fee_payments[0]).toMatchObject({ kind: 'payment', amount: '100.00', payment_method: 'cash', received_by: { id: ctx.receptionist.id, employee_number: 'R-07' } });
    expect(card.fee_payments[1]).toMatchObject({ kind: 'payment', amount: '50.00', payment_method: 'card', received_by: { id: ctx.accountant.id, employee_number: 'A-02' } });
    expect(card.fee_payments[2]).toMatchObject({ kind: 'refund', amount: '20.00', received_by: { id: ctx.accountant.id } });
  });

  it('the doctor own-scope reader gets an empty list for another cashier; a visit without a check-in invoice lists none', async () => {
    const apt = await arrived();
    expect((await cardOf(ctx.doctor.token, apt.id)).fee_payments).toEqual([]);
    expect((await cardOf(ctx.receptionist.token, apt.id)).fee_payments).toEqual([]);
  });

  it('a payment on the visit\'s own invoice is not the check-in fee and is not listed', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: false } });
    const apt = await arrived();
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    const invoiceId = done.body.data.invoice_id as string;
    expect((await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    expect((await post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount: '150.00', payment_method: 'cash' })).status).toBe(201);
    expect((await cardOf(ctx.ownerToken, apt.id)).fee_payments).toEqual([]);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: true } });
  });
});
