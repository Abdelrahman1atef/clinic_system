import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

interface Payment { id: string; payment_number: string; amount: string; payment_method: string; kind: string; invoice_id: string }
interface InvoiceBody { id: string; status: string; patient_balance: string; patient_paid: string; payments: Payment[] }

/**
 * 022 US3 (MVP v1.17 §12 rules 8, 18, 19, §21 Billing 1): taking payments — allowed statuses, the patient balance as the
 * ceiling, status after payment, numbering PAY-00001, the methods (insurance refused), audit and permissions.
 */
describe('billing: payments', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const pay = (token: string, id: string, body: Record<string, unknown>) => post(token, `invoices/${id}/payments`, body);

  const newPatient = async (status: 'active' | 'inactive' = 'active') => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PAY-${seq}`, first_name: 'Pay', last_name: `Patient${seq}`, phone: `+9665000062${String(seq).padStart(2, '0')}`, status } });
  };

  /** An issued invoice for one 100.00 line; the organisation's 15 % VAT makes it 115.00. */
  const issued = async (patientId?: string) => {
    const patient = patientId ?? (await newPatient()).id;
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    const res = await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(res.status).toBe(200);
    return { id: draft.body.data.id as string, patientId: patient };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  it('takes a part payment, then the rest; the status follows and each gets the next PAY number', async () => {
    const inv = await issued();
    const first = await pay(ctx.accountant.token, inv.id, { amount: '50.00', payment_method: 'cash' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ amount: '50.00', payment_method: 'cash', kind: 'payment', invoice_id: inv.id });
    expect(first.body.data.payment_number).toMatch(/^PAY-\d{5}$/);
    expect(await invoiceOf(inv.id)).toMatchObject({ status: 'partially_paid', patient_balance: '65.00', patient_paid: '50.00' });

    const second = await pay(ctx.receptionist.token, inv.id, { amount: 65, payment_method: 'card', reference_number: 'AUTH-1' });
    expect(second.status).toBe(201);
    const n = (p: string) => Number(p.slice(4));
    expect(n(second.body.data.payment_number)).toBe(n(first.body.data.payment_number) + 1);
    const paid = await invoiceOf(inv.id);
    expect(paid).toMatchObject({ status: 'paid', patient_balance: '0.00', patient_paid: '115.00' });
    expect(paid.payments).toHaveLength(2);
  });

  it('numbering starts at PAY-00001 for the organisation', async () => {
    const numbers = (await prisma.payment.findMany({ select: { payment_number: true } })).map((p) => p.payment_number).sort();
    expect(numbers[0]).toBe('PAY-00001');
  });

  it('refuses more than the patient balance (422), and a refused payment changes nothing', async () => {
    const inv = await issued();
    const res = await pay(ctx.accountant.token, inv.id, { amount: '115.01', payment_method: 'cash' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('billing.payment_exceeds_balance'));
    expect(await invoiceOf(inv.id)).toMatchObject({ status: 'issued', patient_balance: '115.00' });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
  });

  it('refuses the insurance method (insurer money goes through insurer payments), a bad method, and a zero or missing amount', async () => {
    const inv = await issued();
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'insurance' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'gold' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '0', payment_method: 'cash' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { payment_method: 'cash' })).status).toBe(422);
    expect((await pay(ctx.accountant.token, inv.id, { amount: '10' })).status).toBe(422);
  });

  it('takes no payment on a draft, a cancelled or a paid invoice (409)', async () => {
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: ctx.patientId, items: [{ description: 'X', unit_price: 10 }] });
    expect((await pay(ctx.accountant.token, draft.body.data.id, { amount: '1', payment_method: 'cash' })).status).toBe(409);

    const cancelled = await issued();
    await prisma.invoice.update({ where: { id: cancelled.id }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Mistake' } }); // an older cancelled invoice (FIN-14: issued ones are no longer cancelled)
    const res = await pay(ctx.accountant.token, cancelled.id, { amount: '1', payment_method: 'cash' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('billing.invoice_cancelled'));

    const full = await issued();
    await pay(ctx.accountant.token, full.id, { amount: '115', payment_method: 'cash' });
    expect((await pay(ctx.accountant.token, full.id, { amount: '1', payment_method: 'cash' })).status).toBe(409);
  });

  it('takes a payment on an overdue invoice and clears it', async () => {
    const inv = await issued();
    await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'overdue' } });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '115', payment_method: 'bank_transfer' })).status).toBe(201);
    expect((await invoiceOf(inv.id)).status).toBe('paid');
  });

  it('an invoice that exists already takes payments although the patient is now inactive', async () => {
    const inv = await issued();
    await prisma.patient.update({ where: { id: inv.patientId }, data: { status: 'inactive' } });
    expect((await pay(ctx.accountant.token, inv.id, { amount: '20', payment_method: 'cash' })).status).toBe(201);
  });

  it('an unknown invoice is 404', async () => {
    expect((await pay(ctx.accountant.token, '6f1d2c3b-0000-4000-8000-000000000000', { amount: '1', payment_method: 'cash' })).status).toBe(404);
  });

  it('two payments at once cannot overpay (the invoice row is locked)', async () => {
    const inv = await issued();
    const results = await Promise.all([1, 2, 3].map(() => pay(ctx.accountant.token, inv.id, { amount: '100', payment_method: 'cash' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await invoiceOf(inv.id)).patient_balance).toBe('15.00');
  });

  it('records the payment in the audit trail with the receiver', async () => {
    const inv = await issued();
    const res = await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'cash' });
    const row = await waitForAudit({ entity_type: 'payment', entity_id: res.body.data.id, action: 'create' });
    expect(row.user_id).toBe(ctx.accountant.id);
  });

  it('permissions: payments:create for owner, receptionist, accountant; not doctor or assistant', async () => {
    const inv = await issued();
    expect((await pay(ctx.doctor.token, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(403);
    expect((await pay(assistant.token, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(403);
    expect((await pay(ctx.ownerToken, inv.id, { amount: '1', payment_method: 'cash' })).status).toBe(201);
  });

  describe('GET /payments', () => {
    it('lists payments with filters and a page; doctor and assistant are refused', async () => {
      const patient = await newPatient();
      const inv = await issued(patient.id);
      await pay(ctx.accountant.token, inv.id, { amount: '10', payment_method: 'card' });
      await pay(ctx.receptionist.token, inv.id, { amount: '5', payment_method: 'cash' });

      const all = await request(app).get(`/api/v1/payments?patient_id=${patient.id}`).set(bearer(ctx.accountant.token));
      expect(all.status).toBe(200);
      expect(all.body.data.total).toBe(2);
      expect(all.body.data.items[0]).toMatchObject({ patient_id: patient.id, invoice_id: inv.id });

      const cash = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&method=cash`).set(bearer(ctx.accountant.token));
      expect(cash.body.data.items.map((p: Payment) => p.payment_method)).toEqual(['cash']);

      const mine = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&received_by=${ctx.receptionist.id}`).set(bearer(ctx.accountant.token));
      expect(mine.body.data.total).toBe(1);

      const none = await request(app).get(`/api/v1/payments?patient_id=${patient.id}&from=2999-01-01`).set(bearer(ctx.accountant.token));
      expect(none.body.data.total).toBe(0);

      expect((await request(app).get('/api/v1/payments').set(bearer(ctx.doctor.token))).status).toBe(403);
      expect((await request(app).get('/api/v1/payments').set(bearer(assistant.token))).status).toBe(403);
    });
  });
});
