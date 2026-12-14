import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Card {
  appointment: { id: string; status: string };
  checkin_invoice?: { id: string; status: string; patient_balance?: string } | null;
  consultation_fee?: string | null;
  invoice?: { id: string; status: string } | null;
  billing_state?: { state: string; invoice_id?: string; invoice_status?: string } | null;
}

/**
 * 037 (MVP v1.33 §8 rule 21, §12 rules 28–29): what the waiting room shows about the consultation paid at reception — the
 * check-in invoice's chip (a doctor sees its state only), the fee that decides *Check in and pay*, a completed visit's invoice
 * falling back to the check-in invoice — and the fee the walk-in dialog reads from `GET /appointments/visit-category`.
 */
describe('billing: the check-in invoice on the Today board', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const board = async (token: string) => {
    const res = await get(token, 'appointments/today');
    expect(res.status).toBe(200);
    return res.body.data.cards as Card[];
  };
  const cardOf = (cards: Card[], appointmentId: string) => cards.find((c) => c.appointment.id === appointmentId);

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-CHT-${seq}`, first_name: 'Board', last_name: `Card${seq}`, phone: `+9665000083${String(seq).padStart(2, '0')}` },
    });
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('shows the fee on cards waiting to be checked in, and the check-in invoice on the card, to the receptionist', async () => {
    const waiting = await createAppointment(ctx, { patientId: (await newPatient()).id, startTime: '10:00' });
    const free = await createAppointment(ctx, { patientId: (await newPatient()).id, providerId: ctx.otherDoctor.id, startTime: '10:30' });
    const paid = await createAppointment(ctx, { patientId: (await newPatient()).id, status: 'checked_in', startTime: '11:00' });
    const invoice = await post(ctx.receptionist.token, `appointments/${paid.id}/invoice`);
    expect(invoice.status).toBe(201);

    const cards = await board(ctx.receptionist.token);
    expect(cardOf(cards, waiting.id)).toMatchObject({ consultation_fee: '200.00', checkin_invoice: null });
    expect(cardOf(cards, free.id)).toMatchObject({ consultation_fee: '0.00' });
    expect(cardOf(cards, paid.id)?.checkin_invoice).toEqual({ id: invoice.body.data.invoice.id, status: 'draft', patient_balance: expect.any(String) });
  });

  it('shows the doctor the check-in invoice\'s state, their permitted consultation fee and no balance', async () => {
    const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, status: 'checked_in', startTime: '12:00' });
    const invoice = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    const card = cardOf(await board(ctx.doctor.token), apt.id);
    expect(card?.checkin_invoice).toEqual({ id: invoice.body.data.invoice.id, status: 'draft' });
    expect(card?.consultation_fee).toBe('200.00');
  });

  it('gives a completed visit without its own invoice the check-in invoice as its invoice and billing state', async () => {
    const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, status: 'checked_in', startTime: '13:00' });
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    const invoiceId = created.body.data.invoice.id as string;
    const issued = await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`);
    await post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Check' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/complete`)).status).toBe(200);

    const card = cardOf(await board(ctx.receptionist.token), apt.id);
    expect(card).toMatchObject({
      invoice: { id: invoiceId, status: 'paid' },
      billing_state: { state: 'invoiced', invoice_id: invoiceId, invoice_status: 'paid' },
      checkin_invoice: { id: invoiceId, status: 'paid' },
    });
  });

  it('answers the walk-in dialog with the consultation fee of the visit category', async () => {
    const patient = await newPatient();
    const fee = async (providerId: string) => {
      const res = await get(ctx.receptionist.token, `appointments/visit-category?patient_id=${patient.id}&provider_id=${providerId}`);
      expect(res.status).toBe(200);
      return res.body.data;
    };
    expect(await fee(ctx.doctor.id)).toMatchObject({ category: 'new_consultation', consultation_fee: '200.00' });
    expect(await fee(ctx.otherDoctor.id)).toMatchObject({ category: 'new_consultation', consultation_fee: '0.00' });
  });
});
