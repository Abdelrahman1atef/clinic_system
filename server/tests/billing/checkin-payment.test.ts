import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface TodayCardBody { appointment: { id: string; status: string; check_in_time: string | null } }

/**
 * 039 (MVP v1.35 §8 rule 22, §12 rule 33; the owner's decisions of 2026-10-23): payment before the waiting room. A check-in
 * waits at the desk (*Awaiting payment*) while the consultation is due; the check-in invoice paid per the clinic's rule — the
 * full patient share by default, or any payment — admits the patient to the waiting room by itself.
 */
describe('billing: payment before the waiting room (§8 rule 22, §12 rule 33)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const checkIn = (id: string, token = ctx.receptionist.token) => post(token, `appointments/${id}/check-in`);
  const statusOf = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { id } })).status;
  const setRule = (data: { checkin_payment_required?: boolean; checkin_payment_rule?: 'full_share' | 'any_amount' }) =>
    prisma.organization.update({ where: { id: ctx.organizationId }, data });

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-PAY-${seq}`, first_name: 'Desk', last_name: `Payer${seq}`, phone: `+9665000083${String(seq).padStart(2, '0')}` },
    });
  };

  /** An appointment of today (unless told otherwise) of a new patient with the fixture doctor (new consultation 200). */
  const appointment = async (o: Parameters<typeof createAppointment>[1] = {}) => createAppointment(ctx, { patientId: (await newPatient()).id, ...o });

  /** The appointment's check-in invoice, issued: 200 + 15 % VAT = 230.00 for the patient. */
  const issuedInvoice = async (appointmentId: string) => {
    const created = await post(ctx.receptionist.token, `appointments/${appointmentId}/invoice`);
    expect(created.status).toBe(201);
    const issued = await post(ctx.receptionist.token, `invoices/${created.body.data.invoice.id}/issue`);
    expect(issued.status).toBe(200);
    return issued.body.data as { id: string; invoice_number: string; patient_balance: string };
  };

  const pay = (invoiceId: string, amount: string | number) => post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount, payment_method: 'cash' });

  /** Checked in while the fee is due: at the desk. */
  const atTheDesk = async () => {
    const apt = await appointment();
    const res = await checkIn(apt.id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('awaiting_payment');
    return apt;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // The fixture doctor charges 200 for a new consultation; the other doctor has no fee of their own (clinic defaults 0).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('admits a patient when an application satisfies the any-amount rule without a cash receipt (v1.65 rule 49)', async () => {
    await setRule({ checkin_payment_required: true, checkin_payment_rule: 'any_amount' });
    try {
      const appointment = await atTheDesk();
      const target = await issuedInvoice(appointment.id);
      const made = await post(ctx.accountant.token, 'invoices', {
        patient_id: appointment.patient_id, items: [{ description: 'Treatment', unit_price: '100.00' }],
      });
      expect(made.status).toBe(201);
      const source = made.body.data.id as string;
      expect((await post(ctx.accountant.token, `invoices/${source}/issue`)).status).toBe(200);
      expect((await pay(source, '115.00')).status).toBe(201);
      expect((await post(ctx.accountant.token, `invoices/${source}/credit-notes`, {
        patient_amount: '30.00', reason: 'Price correction',
      })).status).toBe(201);

      const applied = await post(ctx.accountant.token, `invoices/${source}/settlements`, {
        source: { kind: 'existing_credit', reason: 'Apply retained patient credit to treatment invoice' }, disposition: { kind: 'apply', invoice_id: target.id, amount: '25.00' },
      }).set('Idempotency-Key', 'waiting-credit-01');
      expect(applied.status).toBe(201);
      expect(await statusOf(appointment.id)).toBe('checked_in');
      expect(await prisma.payment.count({ where: { invoice_id: target.id } })).toBe(0);
    } finally {
      await setRule({ checkin_payment_rule: 'full_share' });
    }
  });

  describe('the check-in', () => {
    it.each(['scheduled', 'confirmed'] as const)('of a %s appointment waits at the desk while the consultation is due, from the arrival time', async (status) => {
      const apt = await appointment({ status });
      const res = await checkIn(apt.id);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.appointment_awaiting_payment'));
      expect(res.body.data.status).toBe('awaiting_payment');
      expect(res.body.data.check_in_time).toBeTruthy();
    });

    it('goes straight to the waiting room when the clinic does not require payment first', async () => {
      await setRule({ checkin_payment_required: false });
      try {
        const apt = await appointment();
        const res = await checkIn(apt.id);
        expect(res.body.message).toBe(msg('messages.appointment_checked_in'));
        expect(res.body.data.status).toBe('checked_in');
      } finally {
        await setRule({ checkin_payment_required: true });
      }
    });

    it('goes straight to the waiting room when there is nothing to collect (fee 0)', async () => {
      const free = await appointment({ providerId: ctx.otherDoctor.id });
      expect((await checkIn(free.id)).body.data.status).toBe('checked_in');
    });

    it('046 (MVP v1.44 §8 rule 28): another day is checked in only once confirmed — moved to today, paid first', async () => {
      const tomorrow = await appointment({ date: dayFromToday(1) });
      expect((await checkIn(tomorrow.id)).status).toBe(409);
      const early = await post(ctx.receptionist.token, `appointments/${tomorrow.id}/check-in`, { early: true });
      expect(early.body.data.status).toBe('awaiting_payment');
    });

    it('goes straight to the waiting room when the check-in invoice was paid before the arrival', async () => {
      const apt = await appointment();
      const invoice = await issuedInvoice(apt.id);
      expect((await pay(invoice.id, invoice.patient_balance)).status).toBe(201);
      expect(await statusOf(apt.id)).toBe('scheduled');
      expect((await checkIn(apt.id)).body.data.status).toBe('checked_in');
    });

    it('is the same for a user who cannot invoice: the doctor\'s own check-in waits at the desk for a colleague', async () => {
      const apt = await appointment();
      const res = await checkIn(apt.id, ctx.doctor.token);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('awaiting_payment');
    });

    it('is refused again while the payment is due, and admits once nothing is due any more', async () => {
      const apt = await atTheDesk();
      const again = await checkIn(apt.id);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(msg('appointment.payment_required'));
      await setRule({ checkin_payment_required: false });
      try {
        const admitted = await checkIn(apt.id);
        expect(admitted.status).toBe(200);
        expect(admitted.body.data.status).toBe('checked_in');
      } finally {
        await setRule({ checkin_payment_required: true });
      }
    });
  });

  describe('the payment admits the patient', () => {
    it('full patient share (default): a part payment keeps them at the desk, the rest admits them — audited with the invoice', async () => {
      const apt = await atTheDesk();
      const arrived = (await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).check_in_time;
      const invoice = await issuedInvoice(apt.id);
      expect(invoice.patient_balance).toBe('230.00');

      expect((await pay(invoice.id, 100)).status).toBe(201);
      expect(await statusOf(apt.id)).toBe('awaiting_payment');

      const rest = await pay(invoice.id, '130.00');
      expect(rest.status).toBe(201);
      const row = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
      expect(row.status).toBe('checked_in');
      // The patient has been in the clinic since the arrival: the wait keeps counting from it.
      expect(row.check_in_time?.getTime()).toBe(arrived?.getTime());
      const entry = await waitForAudit({ entity_type: 'appointment', entity_id: apt.id, action: 'update', description: { contains: 'appointment.admitted_paid' } });
      expect(entry.description).toContain(invoice.invoice_number);
      expect(entry.user_id).toBe(ctx.receptionist.id);
      expect(entry.changes).toMatchObject({ status: { before: 'awaiting_payment', after: 'checked_in' } });
    });

    it('any payment: the first payment admits them', async () => {
      await setRule({ checkin_payment_rule: 'any_amount' });
      try {
        const apt = await atTheDesk();
        const invoice = await issuedInvoice(apt.id);
        expect((await pay(invoice.id, 10)).status).toBe(201);
        expect(await statusOf(apt.id)).toBe('checked_in');
      } finally {
        await setRule({ checkin_payment_rule: 'full_share' });
      }
    });

    it('an issued check-in invoice with nothing for the patient to pay (a 100 % discount) admits them on issue', async () => {
      const apt = await atTheDesk();
      const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      const id = created.body.data.invoice.id as string;
      const discounted = await putFresh(app, `/api/v1/invoices/${id}`, ctx.ownerToken, { discount_type: 'percentage', discount_amount: 100 });
      expect(discounted.status).toBe(200);
      expect(discounted.body.data.patient_balance).toBe('0.00');
      expect((await post(ctx.receptionist.token, `invoices/${id}/issue`)).status).toBe(200);
      expect(await statusOf(apt.id)).toBe('checked_in');
    });

    it('a draft or a cancelled check-in invoice admits nobody; *Take payment* then prepares a new one', async () => {
      const apt = await atTheDesk();
      const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect(created.status).toBe(201);
      expect(await statusOf(apt.id)).toBe('awaiting_payment');
      const cancelled = await post(ctx.ownerToken, `invoices/${created.body.data.invoice.id}/cancel`, { reason: 'Wrong doctor' });
      expect(cancelled.status).toBe(200);
      expect(await statusOf(apt.id)).toBe('awaiting_payment');
      const again = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect(again.status).toBe(201);
      expect(again.body.data.invoice.id).not.toBe(created.body.data.invoice.id);
    });

    it('a payment after the patient was let in is kept and changes nothing more', async () => {
      const apt = await atTheDesk();
      const invoice = await issuedInvoice(apt.id);
      expect((await post(ctx.receptionist.token, `appointments/${apt.id}/admit-unpaid`, { reason: 'Card machine down' })).status).toBe(200);
      const paid = await pay(invoice.id, invoice.patient_balance);
      expect(paid.status).toBe(201);
      const row = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
      expect(row).toMatchObject({ status: 'checked_in', unpaid_admission_reason: 'Card machine down' });
    });
  });

  describe('while at the desk', () => {
    it('no visit can start, and the refusal names the desk rather than claiming the patient never checked in', async () => {
      const apt = await atTheDesk();
      const res = await post(ctx.doctor.token, 'encounters', { appointment_id: apt.id, chief_complaint: 'Pain' });
      expect(res.status).toBe(409);
      // #721: this appointment IS checked in - it is waiting at the desk for payment - so "must be checked in or in progress"
      // sent a reader looking for an arrival that had already happened. The refusal names the two ways forward instead.
      expect(res.body.message).toBe(msg('errors.appointment_awaiting_payment'));
      expect(res.body.message).not.toBe(msg('errors.appointment_not_ready'));
    });

    it('the patient may still leave: no-show and cancel are allowed', async () => {
      const gone = await atTheDesk();
      // 046 (§8 rule 29): before its booked time a no-show is confirmed (`early`) — the test runs at any hour.
      const noShow = await post(ctx.receptionist.token, `appointments/${gone.id}/no-show`, { early: true });
      expect(noShow.status).toBe(200);
      expect(noShow.body.data.status).toBe('no_show');
      const left = await atTheDesk();
      const cancelled = await request(app).delete(`/api/v1/appointments/${left.id}`).set(bearer(ctx.receptionist.token)).send({ cancellation_reason: 'Left' });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.status).toBe('cancelled');
    });

    it('the Today board shows the card at the desk, and the stats count it apart from the waiting room', async () => {
      const apt = await atTheDesk();
      const board = await get(ctx.receptionist.token, 'appointments/today');
      const card = (board.body.data.cards as TodayCardBody[]).find((c) => c.appointment.id === apt.id);
      expect(card?.appointment).toMatchObject({ status: 'awaiting_payment', check_in_time: expect.any(String) });
      const stats = await get(ctx.receptionist.token, 'appointments/today/stats');
      expect(stats.body.data.awaiting_payment).toBeGreaterThanOrEqual(1);
      const rows = await prisma.appointment.groupBy({ by: ['status'], where: { branch_id: ctx.branchId, date: parseDate(today()) }, _count: true });
      const count = (s: string) => rows.find((r) => r.status === s)?._count ?? 0;
      expect(stats.body.data.awaiting_payment).toBe(count('awaiting_payment'));
      expect(stats.body.data.waiting).toBe(count('checked_in'));
    });

    it('the walk-in dialog learns whether the clinic collects before the waiting room', async () => {
      const patient = await newPatient();
      const ask = async () =>
        (await get(ctx.receptionist.token, `appointments/visit-category?patient_id=${patient.id}&provider_id=${ctx.doctor.id}`)).body.data as {
          consultation_fee: string; checkin_payment_required: boolean;
        };
      expect(await ask()).toMatchObject({ consultation_fee: '200.00', checkin_payment_required: true });
      await setRule({ checkin_payment_required: false });
      try {
        expect(await ask()).toMatchObject({ checkin_payment_required: false });
      } finally {
        await setRule({ checkin_payment_required: true });
      }
    });
  });
});
