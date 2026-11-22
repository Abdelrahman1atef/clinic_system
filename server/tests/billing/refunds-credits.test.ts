import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

interface Payment { id: string; payment_number: string; amount: string; kind: string; refund_of_payment_id: string | null; refund_reason: string | null; payment_method: string; invoice: { id: string; status: string; patient_balance: string } }
interface CreditNote { id: string; credit_number: string; reason: string; procedure_id: string | null; patient_amount: string; insurer_amount: string; patient_tax: string; insurer_tax: string; invoice: { id: string; status: string; patient_balance: string; insurer_balance: string } }
interface InvoiceBody {
  id: string; status: string; patient_balance: string; insurer_balance: string; patient_paid: string; insurer_paid: string; credit_patient: string; credit_insurer: string;
  payments: Payment[]; credit_notes: CreditNote[];
}

/**
 * 022 US7 (MVP v1.17 §12 rules 18-21, §21 Billing 2, 4, 5): refunds against a payment, credit notes per share, the status after
 * either, the numbering, and the credit-note suggestion when a procedure of an issued invoice is cancelled.
 */
describe('billing: refunds and credit notes', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let companyId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const refund = (token: string, paymentId: string, body: Record<string, unknown>) => post(token, `payments/${paymentId}/refund`, body);
  const credit = (token: string, invoiceId: string, body: Record<string, unknown>) => post(token, `invoices/${invoiceId}/credit-notes`, body);

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-REF-${seq}`, first_name: 'Ref', last_name: `Patient${seq}`, phone: `+9665000082${String(seq).padStart(2, '0')}` } });
  };

  /** An issued invoice for one 100.00 line (115.00 with the organisation's 15 % VAT). */
  const issued = async (patientId?: string, price = 100) => {
    const patient = patientId ?? (await newPatient()).id;
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient, items: [{ description: 'Filling', unit_price: price }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return { id: draft.body.data.id as string, patientId: patient };
  };
  const pay = async (invoiceId: string, amount: string, method = 'cash') => {
    const res = await post(ctx.accountant.token, `invoices/${invoiceId}/payments`, { amount, payment_method: method });
    expect(res.status).toBe(201);
    return res.body.data as Payment;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Refund Insurer' } })).id;
  });
  afterAll(disconnectDb);

  describe('refunds', () => {
    it.each([
      ['115.00', 'paid', '0.00'],
      ['100.00', 'partially_paid', '15.00'],
    ])('refuses an ordinary refund after a receipt of %s would increase debt (v1.65 rule 49)', async (amount, status, balance) => {
      const inv = await issued();
      const payment = await pay(inv.id, amount);
      const res = await refund(ctx.accountant.token, payment.id, { amount: '20.00', reason: 'Service returned' });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('billing.refund_creates_debt'));
      expect(await invoiceOf(inv.id)).toMatchObject({
        status, patient_paid: amount, patient_balance: balance, payments: [{ id: payment.id, kind: 'payment' }],
      });
    });

    it('refunds part of a payment: a refund row linked to it, the invoice follows', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '115.00');
      const res = await refund(ctx.accountant.token, payment.id, { amount: '40.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.refund_recorded'));
      expect(res.body.data).toMatchObject({
        kind: 'refund', refund_kind: 'payment_error', amount: '40.00', refund_of_payment_id: payment.id,
        refund_reason: 'Receipt entered in error', payment_method: 'cash',
        invoice: { id: inv.id, status: 'partially_paid', patient_balance: '40.00' },
      });
      expect(res.body.data.payment_number).toMatch(/^PAY-\d{5}$/);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'partially_paid', patient_paid: '75.00', patient_balance: '40.00' });
      expect(await prisma.payment.findUnique({ where: { id: res.body.data.id }, select: { refund_kind: true } }))
        .toEqual({ refund_kind: 'payment_error' });
    });

    it('refuses more than the remaining refundable amount of that payment (422), counting earlier refunds (§21 Billing 2)', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '100.00');
      await refund(ctx.accountant.token, payment.id, { amount: '30.00', refund_kind: 'payment_error', reason: 'First correction' });
      const over = await refund(ctx.accountant.token, payment.id, { amount: '70.01', reason: 'Too much' });
      expect(over.status).toBe(422);
      expect(over.body.message).toBe(msg('billing.refund_exceeds'));
      expect((await refund(ctx.accountant.token, payment.id, { amount: '70.00', refund_kind: 'payment_error', reason: 'The rest' })).status).toBe(201);
      expect((await refund(ctx.accountant.token, payment.id, { amount: '0.01', reason: 'Nothing left' })).status).toBe(422);
    });

    it('a refunded-in-full payment returns the invoice to issued; two refunds at once cannot exceed the payment', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '115.00');
      const results = await Promise.all([1, 2, 3].map(() => refund(ctx.accountant.token, payment.id, {
        amount: '100.00', refund_kind: 'payment_error', reason: 'Duplicate entry',
      })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'partially_paid', patient_paid: '15.00' });
      expect((await refund(ctx.accountant.token, payment.id, { amount: '15.00', refund_kind: 'payment_error', reason: 'Rest' })).status).toBe(201);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'issued', patient_paid: '0.00', patient_balance: '115.00' });
    });

    it('validates the body (amount above zero, a reason) and refuses a refund row or an unknown payment', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '50.00');
      expect((await refund(ctx.accountant.token, payment.id, { amount: '0', reason: 'Zero' })).status).toBe(422);
      expect((await refund(ctx.accountant.token, payment.id, { amount: '5', refund_kind: 'payment_error' })).status).toBe(422);
      expect((await refund(ctx.accountant.token, payment.id, { reason: 'No amount' })).status).toBe(422);
      expect((await refund(ctx.accountant.token, payment.id, { amount: '5', refund_kind: 'other', reason: 'Invalid kind' })).status).toBe(422);
      const made = await refund(ctx.accountant.token, payment.id, { amount: '5', refund_kind: 'payment_error', reason: 'Wrong amount' });
      expect(made.status).toBe(201);
      expect((await refund(ctx.accountant.token, made.body.data.id, { amount: '1', reason: 'Refund of a refund' })).status).toBe(409);
      expect((await refund(ctx.accountant.token, '6f1d2c3b-0000-4000-8000-000000000000', { amount: '1', reason: 'Unknown' })).status).toBe(404);
    });

    it('a refund on an insured invoice changes only the patient share paid; the insurer balance is untouched', async () => {
      const patient = await newPatient();
      const set = await request(app).put(`/api/v1/patients/${patient.id}/coverage`).set(bearer(ctx.ownerToken)).send({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, national_id: '1000000099', national_id_type: 'national_id' });
      expect(set.status).toBe(200);
      const inv = await issued(patient.id);
      // 100.00 line: patient 20 + 3 tax = 23.00; insurer 80 + 12 tax = 92.00.
      expect(await invoiceOf(inv.id)).toMatchObject({ patient_balance: '23.00', insurer_balance: '92.00' });
      const payment = await pay(inv.id, '23.00');
      const insurerPaid = await post(ctx.accountant.token, 'insurer-payments', { insurance_company_id: companyId, amount: '92.00', payment_date: today(), method: 'bank_transfer', allocations: [{ invoice_id: inv.id, amount: '92.00' }] });
      expect(insurerPaid.status).toBe(201);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'paid', patient_balance: '0.00', insurer_balance: '0.00' });

      expect((await refund(ctx.accountant.token, payment.id, { amount: '10.00', refund_kind: 'payment_error', reason: 'Wrong amount' })).status).toBe(201);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'partially_paid', patient_paid: '13.00', patient_balance: '10.00', insurer_paid: '92.00', insurer_balance: '0.00' });
    });

    it('records the refund in the audit trail with the person who made it', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '20.00');
      const res = await refund(ctx.accountant.token, payment.id, { amount: '5.00', refund_kind: 'payment_error', reason: 'Wrong amount' });
      const row = await waitForAudit({ entity_type: 'payment', entity_id: res.body.data.id, action: 'create' });
      expect(row.user_id).toBe(ctx.accountant.id);
    });

    it('permissions: Payments Refund is for Owner, Admin and Accountant — receptionist, doctor and assistant get 403', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '30.00');
      expect((await refund(ctx.receptionist.token, payment.id, { amount: '1', reason: 'No' })).status).toBe(403);
      expect((await refund(ctx.doctor.token, payment.id, { amount: '1', reason: 'No' })).status).toBe(403);
      expect((await refund(assistant.token, payment.id, { amount: '1', reason: 'No' })).status).toBe(403);
      expect((await refund(ctx.ownerToken, payment.id, { amount: '1', refund_kind: 'payment_error', reason: 'Wrong amount' })).status).toBe(201);
    });
  });

  describe('credit notes', () => {
    it('takes an amount per share, numbers it CN-YYYY-00001 and lowers the balance; each share is capped at what remains', async () => {
      const inv = await issued();
      const year = today().slice(0, 4);
      const over = await credit(ctx.accountant.token, inv.id, { reason: 'Too much', patient_amount: '120.00' });
      expect(over.status).toBe(422);
      expect(over.body.message).toBe(msg('billing.credit_exceeds'));

      const first = await credit(ctx.accountant.token, inv.id, { reason: 'Price correction', patient_amount: '100.00' });
      expect(first.status).toBe(201);
      expect(first.body.message).toBe(msg('messages.credit_note_created'));
      expect(first.body.data.credit_number).toBe(`CN-${year}-00001`);
      expect(first.body.data).toMatchObject({ patient_amount: '100.00', insurer_amount: '0.00', patient_tax: '13.04', invoice: { patient_balance: '15.00' } });
      expect(await invoiceOf(inv.id)).toMatchObject({ credit_patient: '100.00', patient_balance: '15.00', status: 'issued' });

      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Again', patient_amount: '15.01' })).status).toBe(422);
      const second = await credit(ctx.accountant.token, inv.id, { reason: 'Rest', patient_amount: '15.00' });
      expect(second.status).toBe(201);
      expect(second.body.data.credit_number).toBe(`CN-${year}-00002`);
      expect(await invoiceOf(inv.id)).toMatchObject({ patient_balance: '0.00', status: 'paid' });
    });

    it('needs something to credit and a reason (422)', async () => {
      const inv = await issued();
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Nothing' })).status).toBe(422);
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Zero', patient_amount: '0', insurer_amount: '0' })).status).toBe(422);
      expect((await credit(ctx.accountant.token, inv.id, { patient_amount: '5' })).status).toBe(422);
    });

    it('credits the insurer share too, and caps it at the insurer total', async () => {
      const patient = await newPatient();
      await request(app).put(`/api/v1/patients/${patient.id}/coverage`).set(bearer(ctx.ownerToken)).send({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, national_id: '1000000099', national_id_type: 'national_id' });
      const inv = await issued(patient.id);
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Too high', insurer_amount: '92.01' })).status).toBe(422);
      const res = await credit(ctx.accountant.token, inv.id, { reason: 'Insurer rejected a line', insurer_amount: '46.00' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ insurer_amount: '46.00', patient_amount: '0.00', invoice: { insurer_balance: '46.00', patient_balance: '23.00' } });
    });

    it('the status becomes refunded once all the money is refunded and the balance is cleared by credit', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '115.00');
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Cancelled treatment', patient_amount: '115.00' })).status).toBe(201);
      expect((await refund(ctx.accountant.token, payment.id, { amount: '115.00', reason: 'Service not given' })).status).toBe(201);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'refunded', patient_balance: '0.00' });
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'More', patient_amount: '1' })).status).toBe(409);
    });

    it('caps ordinary refunds at unconsumed patient credit under the invoice lock (v1.65 rule 49)', async () => {
      const inv = await issued();
      const payment = await pay(inv.id, '115.00');
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Price correction', patient_amount: '20.00' })).status).toBe(201);
      expect((await refund(ctx.accountant.token, payment.id, { amount: '20.01', reason: 'Above credit' })).status).toBe(409);
      const results = await Promise.all([
        refund(ctx.accountant.token, payment.id, { amount: '20.00', reason: 'Return credit' }),
        refund(ctx.accountant.token, payment.id, { amount: '20.00', reason: 'Return credit again' }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await invoiceOf(inv.id)).toMatchObject({ status: 'paid', patient_paid: '95.00', patient_balance: '0.00' });
    });

    it('a draft or a cancelled invoice takes no credit note (409)', async () => {
      const draft = await post(ctx.accountant.token, 'invoices', { patient_id: ctx.patientId, items: [{ description: 'X', unit_price: 10 }] });
      expect((await credit(ctx.accountant.token, draft.body.data.id, { reason: 'Draft', patient_amount: '1' })).status).toBe(409);
      const inv = await issued();
      await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Mistake' } }); // an older cancelled invoice (FIN-14)
      expect((await credit(ctx.accountant.token, inv.id, { reason: 'Cancelled', patient_amount: '1' })).status).toBe(409);
    });

    it('lists the credit notes of an invoice; the audit trail records each', async () => {
      const inv = await issued();
      const made = await credit(ctx.accountant.token, inv.id, { reason: 'Listed', patient_amount: '10.00' });
      const list = await request(app).get(`/api/v1/invoices/${inv.id}/credit-notes`).set(bearer(ctx.accountant.token));
      expect(list.status).toBe(200);
      expect(list.body.data.items.map((c: CreditNote) => c.id)).toEqual([made.body.data.id]);
      const row = await waitForAudit({ entity_type: 'credit_note', entity_id: made.body.data.id, action: 'create' });
      expect(row.user_id).toBe(ctx.accountant.id);
    });

    it('permissions: Invoices Update creates (receptionist, doctor, assistant 403); Invoices Read lists (assistant 403)', async () => {
      const inv = await issued();
      expect((await credit(ctx.receptionist.token, inv.id, { reason: 'No', patient_amount: '1' })).status).toBe(403);
      expect((await credit(ctx.doctor.token, inv.id, { reason: 'No', patient_amount: '1' })).status).toBe(403);
      expect((await credit(assistant.token, inv.id, { reason: 'No', patient_amount: '1' })).status).toBe(403);
      expect((await request(app).get(`/api/v1/invoices/${inv.id}/credit-notes`).set(bearer(assistant.token))).status).toBe(403);
      expect((await credit(ctx.ownerToken, inv.id, { reason: 'Yes', patient_amount: '1' })).status).toBe(201);
    });
  });

  describe('cancelling a procedure of an issued invoice (§21 Billing 5, 32-33)', () => {
    it('the cancel is refused (billed_locked) until a procedure credit note covers the line; the note takes the line amounts, once; then the cancel goes through (v1.63.8, rule 44)', async () => {
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
      const procedure = await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' });
      const done = await post(ctx.ownerToken, `encounters/${visit.id}/complete`);
      const invoiceId = done.body.data.invoice_id as string;
      expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);

      expect((await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
      const cancelled = await request(app).put(`/api/v1/procedures/${procedure.body.data.id}`).set(bearer(ctx.ownerToken)).send({ status: 'cancelled' });
      expect(cancelled.status).toBe(409);
      expect(cancelled.body.message).toMatch(/INV-\d{4}-\d+/);

      const note = await credit(ctx.accountant.token, invoiceId, { reason: 'Procedure cancelled', procedure_id: procedure.body.data.id });
      expect(note.status).toBe(201);
      expect(note.body.data).toMatchObject({ procedure_id: procedure.body.data.id, patient_amount: '115.00', insurer_amount: '0.00', patient_tax: '15.00' });
      expect((await credit(ctx.accountant.token, invoiceId, { reason: 'Again', procedure_id: procedure.body.data.id })).status).toBe(409);
      expect((await credit(ctx.accountant.token, invoiceId, { reason: 'Unknown', procedure_id: '6f1d2c3b-0000-4000-8000-000000000000' })).status).toBe(422);
      // the line is credited, so the procedure is no longer billed: its own save may cancel it, with no suggestion left
      const after = await request(app).put(`/api/v1/procedures/${procedure.body.data.id}`).set(bearer(ctx.ownerToken)).send({ status: 'cancelled' });
      expect(after.status).toBe(200);
      expect(after.body.data.warnings ?? []).not.toContain('billing.credit_note_suggested');
    });

    it('a procedure that is on no issued invoice raises no suggestion (a draft is refreshed instead)', async () => {
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
      const procedure = await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' });
      await post(ctx.ownerToken, `encounters/${visit.id}/complete`);
      await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' });
      const cancelled = await request(app).put(`/api/v1/procedures/${procedure.body.data.id}`).set(bearer(ctx.ownerToken)).send({ status: 'cancelled' });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.warnings ?? []).not.toContain('billing.credit_note_suggested');
    });
  });

  describe('a line discount above its amount (§21 Billing 4)', () => {
    it('is refused on a draft line (422 invoice.discount_too_high)', async () => {
      const patient = await newPatient();
      const res = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Gel', unit_price: 10, quantity: 2, discount: '20.01' }] });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('invoice.discount_too_high'));
      const ok = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Gel', unit_price: 10, quantity: 2, discount: '20.00' }] });
      expect(ok.status).toBe(201);
      expect(ok.body.data.total).toBe('0.00');
    });
  });
});
