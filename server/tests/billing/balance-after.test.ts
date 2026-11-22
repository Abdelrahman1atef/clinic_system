import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { standingWith } from '../../src/shared/payment-standing';
import { runWithContext } from '../../src/shared/request-context';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 5, 10, minute));
const money = (v: string) => ({ toString: () => v });

/**
 * 062 FR-011: `balance_after` of each payment row of the invoice detail is the ticket's own `standing.remaining` (one calculation, `shared/payment-standing.ts`): the rows up to
 * that payment and the credit notes made by then. A receipt reprint therefore matches the ticket of the same payment and never moves when a later payment, refund or credit
 * note is made.
 */
describe('billing: the balance after a payment (one calculation for the receipt and the ticket)', () => {
  describe('standingWith', () => {
    const payments = [
      { id: 'p1', kind: 'payment', amount: money('300.00') },
      { id: 'p2', kind: 'payment', amount: money('100.00') },
      { id: 'r1', kind: 'refund', amount: money('20.00') },
    ];

    it('counts the rows up to the payment and the credit notes made by then, never a later row or note', () => {
      const credits = [{ created_at: at(5), patient_amount: money('50.00') }];
      const input = { patientTotal: money('786.60'), payments, credits };
      expect(standingWith({ ...input, paymentId: 'p1', at: at(1) })).toEqual({ netPaid: 30000, credited: 0, remaining: 48660 });
      expect(standingWith({ ...input, paymentId: 'p2', at: at(10) })).toEqual({ netPaid: 40000, credited: 5000, remaining: 33660 });
      expect(standingWith({ ...input, paymentId: 'r1', at: at(11) })).toEqual({ netPaid: 38000, credited: 5000, remaining: 35660 });
    });

    it('follows a three-digit currency', () => {
      const result = runWithContext({ requestId: 't', currencyDigits: 3 }, () =>
        standingWith({ patientTotal: money('10.500'), payments: [{ id: 'p1', kind: 'payment', amount: money('4.250') }], credits: [], paymentId: 'p1', at: at(1) })
      );
      expect(result).toEqual({ netPaid: 4250, credited: 0, remaining: 6250 });
    });

    it('an overpaid invoice owes nothing (the credit due is shown apart)', () => {
      const result = standingWith({ patientTotal: money('100.00'), payments: [{ id: 'p1', kind: 'payment', amount: money('100.00') }], credits: [{ created_at: at(1), patient_amount: money('30.00') }], paymentId: 'p1', at: at(2) });
      expect(result.remaining).toBe(0);
    });
  });

  describe('the invoice detail', () => {
    let ctx: CycleContext;
    let invoiceId: string;
    const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
    const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
    const pay = async (amount: string) => {
      const res = await post(ctx.accountant.token, `invoices/${invoiceId}/payments`, { amount, payment_method: 'cash' });
      expect(res.status).toBe(201);
      return res.body.data as { id: string };
    };
    const rows = async () => ((await get(ctx.accountant.token, `invoices/${invoiceId}`)).body.data.payments as { id: string; kind: string; balance_after: string }[]);
    const ticketRemaining = async (id: string) => (await get(ctx.accountant.token, `payments/${id}/ticket`)).body.data.standing.remaining as string;

    beforeAll(async () => {
      await resetDb();
      ctx = await seedCycleContext(app);
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-BAL-1', first_name: 'Bal', last_name: 'Patient', phone: '+966500009412' } });
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Pain' });
      expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
      invoiceId = (await post(ctx.doctor.token, `encounters/${visit.id}/complete`)).body.data.invoice_id as string; // 115.00 with VAT
      expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    });
    afterAll(disconnectDb);

    it('equals the ticket of the same payment for a payment, a later payment, a later refund and a later credit note - and does not move', async () => {
      const first = await pay('50.00');
      const second = await pay('30.00');
      const refund = await post(ctx.accountant.token, `payments/${first.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
      expect(refund.status).toBe(201);
      const before = await rows();
      expect(before.map((r) => r.balance_after)).toEqual(['65.00', '35.00', '45.00']);
      for (const row of before) expect(row.balance_after).toBe(await ticketRemaining(row.id));

      // a credit note made after all of them: the earlier rows keep what they said, a new payment after it reads net of it
      expect((await post(ctx.accountant.token, `invoices/${invoiceId}/credit-notes`, { reason: 'Price correction', patient_amount: '15.00' })).status).toBe(201);
      const afterCredit = await rows();
      expect(afterCredit.map((r) => r.balance_after)).toEqual(['65.00', '35.00', '45.00']);
      const third = await pay('10.00');
      const last = (await rows()).find((r) => r.id === third.id);
      expect(last?.balance_after).toBe(await ticketRemaining(third.id));
      expect(last?.balance_after).toBe('20.00'); // 115.00 - 15.00 credited - (50 + 30 - 10 + 10) paid
      expect(second.id).toBeTruthy();
    });

    it('a doctor (summary scope) gets no payment rows and so no figure', async () => {
      expect((await get(ctx.doctor.token, `invoices/${invoiceId}`)).body.data.payments).toEqual([]);
    });
  });
});
