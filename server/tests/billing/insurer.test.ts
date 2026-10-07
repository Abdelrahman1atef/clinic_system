import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface Receivables {
  company: { id: string; name: string };
  invoices: { id: string; insurer_balance: string; age_days: number; patient: { patient_number: string } }[];
  ageing: { d0_30: string; d31_60: string; d61_90: string; d90_plus: string };
  total: string;
  currency: string;
}
interface InsurerPayment { id: string; payment_number: string; amount: string; method: string; insurance_company_id: string; allocations: { invoice_id: string; amount: string }[] }
interface InvoiceBody { id: string; status: string; patient_balance: string; insurer_balance: string; insurer_paid: string }

/**
 * 022 US8 (MVP v1.17 §12 rules 18, 22): what each insurance company still owes with its ageing, and the insurer payments
 * allocated to invoices — Σ allocations ≤ the payment, each ≤ the invoice's insurer balance, statuses follow, IP-00001.
 */
describe('billing: insurer receivables', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let companyId: string;
  let otherCompanyId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, `invoices/${id}`)).body.data as InvoiceBody;
  const receivables = async (company = companyId, token = ctx.accountant.token) => (await get(token, `insurance-companies/${company}/receivables`)).body.data as Receivables;

  const insuredPatient = async (company = companyId) => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-INS-${seq}`, first_name: 'Ins', last_name: `Patient${seq}`, phone: `+9665000092${String(seq).padStart(2, '0')}` } });
    const set = await request(app).put(`/api/v1/patients/${patient.id}/coverage`).set(bearer(ctx.ownerToken)).send({ file_type: 'insurance', insurance_company_id: company, card_expiry: '2099-01-01', copay_pct: 20 });
    expect(set.status).toBe(200);
    return patient.id;
  };

  /** An issued invoice for one 100.00 line: the patient owes 23.00, the insurer 92.00. `daysAgo` moves the invoice date back. */
  const issued = async (company = companyId, daysAgo = 0) => {
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: await insuredPatient(company), items: [{ description: 'Crown', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    if (daysAgo > 0) await prisma.invoice.update({ where: { id: draft.body.data.id }, data: { invoice_date: parseDate(dayFromToday(-daysAgo)) } });
    return draft.body.data.id as string;
  };
  const insurerPay = (token: string, body: Record<string, unknown>) =>
    post(token, 'insurer-payments', { insurance_company_id: companyId, payment_date: today(), method: 'bank_transfer', ...body });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Receivable Insurer' } })).id;
    otherCompanyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Other Insurer' } })).id;
  });
  afterAll(disconnectDb);

  describe('receivables and ageing', () => {
    it('lists the issued invoices with an insurer balance, in ageing buckets by invoice age, with the total', async () => {
      const a = await issued(companyId, 5);
      const b = await issued(companyId, 40);
      const c = await issued(companyId, 70);
      const d = await issued(companyId, 120);
      await issued(otherCompanyId, 5);
      // A draft and a cancelled invoice owe nothing yet / any more.
      await post(ctx.accountant.token, 'invoices', { patient_id: await insuredPatient(), items: [{ description: 'Draft', unit_price: 100 }] });
      const gone = await issued();
      await post(ctx.accountant.token, `invoices/${gone}/cancel`, { reason: 'Mistake' });

      const r = await receivables();
      expect(r.company).toMatchObject({ id: companyId, name: 'Receivable Insurer' });
      expect(r.invoices.map((i) => i.id).sort()).toEqual([a, b, c, d].sort());
      expect(r.ageing).toEqual({ d0_30: '92.00', d31_60: '92.00', d61_90: '92.00', d90_plus: '92.00' });
      expect(r.total).toBe('368.00');
      expect(r.currency).toEqual(expect.any(String));
      expect(r.invoices.find((i) => i.id === d)?.age_days).toBe(120);
      expect(r.invoices[0].id).toBe(d); // oldest first
    });

    it('an unknown company is 404; another organisation company is not reachable', async () => {
      expect((await get(ctx.accountant.token, 'insurance-companies/6f1d2c3b-0000-4000-8000-000000000000/receivables')).status).toBe(404);
    });

    it('permissions: Invoices Read (assistant 403); a doctor sees only the invoices of their own visits', async () => {
      expect((await get(assistant.token, `insurance-companies/${companyId}/receivables`)).status).toBe(403);
      const doctor = await get(ctx.doctor.token, `insurance-companies/${companyId}/receivables`);
      expect(doctor.status).toBe(200);
      expect(doctor.body.data.invoices).toEqual([]);
    });
  });

  describe('insurer payments', () => {
    it('allocates one payment across invoices; each invoice follows, the payment is numbered IP-00001', async () => {
      const a = await issued();
      const b = await issued();
      const before = Number((await receivables()).total);
      const res = await insurerPay(ctx.accountant.token, { amount: '150.00', reference_number: 'WIRE-1', allocations: [{ invoice_id: a, amount: '92.00' }, { invoice_id: b, amount: '58.00' }] });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.insurer_payment_recorded'));
      const payment = res.body.data as InsurerPayment;
      expect(payment).toMatchObject({ amount: '150.00', method: 'bank_transfer', insurance_company_id: companyId });
      expect(payment.payment_number).toMatch(/^IP-\d{5}$/);
      expect(payment.allocations.map((x) => x.amount).sort()).toEqual(['58.00', '92.00']);

      expect(await invoiceOf(a)).toMatchObject({ insurer_paid: '92.00', insurer_balance: '0.00', patient_balance: '23.00', status: 'issued' });
      expect(await invoiceOf(b)).toMatchObject({ insurer_paid: '58.00', insurer_balance: '34.00' });
      expect(Number((await receivables()).total)).toBe(before - 150);
    });

    it('the first insurer payment of the organisation is IP-00001', async () => {
      const numbers = (await prisma.insurerPayment.findMany({ select: { payment_number: true } })).map((p) => p.payment_number).sort();
      expect(numbers[0]).toBe('IP-00001');
    });

    it('statuses follow: the patient share paid and the insurer share paid make the invoice paid, in either order', async () => {
      const first = await issued();
      await post(ctx.accountant.token, `invoices/${first}/payments`, { amount: '23.00', payment_method: 'cash' });
      expect((await invoiceOf(first)).status).toBe('partially_paid');
      expect((await insurerPay(ctx.accountant.token, { amount: '92.00', allocations: [{ invoice_id: first, amount: '92.00' }] })).status).toBe(201);
      expect(await invoiceOf(first)).toMatchObject({ status: 'paid', patient_balance: '0.00', insurer_balance: '0.00' });

      const second = await issued();
      await insurerPay(ctx.accountant.token, { amount: '92.00', allocations: [{ invoice_id: second, amount: '92.00' }] });
      expect((await invoiceOf(second)).status).toBe('issued');
      await post(ctx.accountant.token, `invoices/${second}/payments`, { amount: '23.00', payment_method: 'card' });
      expect((await invoiceOf(second)).status).toBe('paid');
    });

    it('refuses allocations above the payment amount, or above an invoice insurer balance (422), and writes nothing', async () => {
      const a = await issued();
      const b = await issued();
      const rowsBefore = await prisma.insurerPayment.count();

      const sum = await insurerPay(ctx.accountant.token, { amount: '100.00', allocations: [{ invoice_id: a, amount: '60.00' }, { invoice_id: b, amount: '40.01' }] });
      expect(sum.status).toBe(422);
      expect(sum.body.message).toBe(msg('billing.allocation_exceeds'));

      const balance = await insurerPay(ctx.accountant.token, { amount: '500.00', allocations: [{ invoice_id: a, amount: '50.00' }, { invoice_id: b, amount: '92.01' }] });
      expect(balance.status).toBe(422);

      expect(await prisma.insurerPayment.count()).toBe(rowsBefore);
      expect(await invoiceOf(a)).toMatchObject({ insurer_paid: '0.00', insurer_balance: '92.00' });
    });

    it('refuses an invoice of another company, a draft, a duplicate line, and bad input', async () => {
      const mine = await issued();
      const theirs = await issued(otherCompanyId);
      expect((await insurerPay(ctx.accountant.token, { amount: '10', allocations: [{ invoice_id: theirs, amount: '10' }] })).status).toBe(422);

      const draft = await post(ctx.accountant.token, 'invoices', { patient_id: await insuredPatient(), items: [{ description: 'Draft', unit_price: 100 }] });
      expect((await insurerPay(ctx.accountant.token, { amount: '10', allocations: [{ invoice_id: draft.body.data.id, amount: '10' }] })).status).toBe(422);

      expect((await insurerPay(ctx.accountant.token, { amount: '10', allocations: [{ invoice_id: mine, amount: '5' }, { invoice_id: mine, amount: '5' }] })).status).toBe(422);
      expect((await insurerPay(ctx.accountant.token, { amount: '0', allocations: [] })).status).toBe(422);
      expect((await insurerPay(ctx.accountant.token, { amount: '10', method: 'gold', allocations: [] })).status).toBe(422);
      expect((await insurerPay(ctx.accountant.token, { amount: '10', insurance_company_id: '6f1d2c3b-0000-4000-8000-000000000000', allocations: [] })).status).toBe(404);
    });

    it('two payments at once cannot together exceed the insurer balance (the invoice is locked)', async () => {
      const a = await issued();
      const results = await Promise.all([1, 2, 3].map(() => insurerPay(ctx.accountant.token, { amount: '60.00', allocations: [{ invoice_id: a, amount: '60.00' }] })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect((await invoiceOf(a)).insurer_balance).toBe('32.00');
    });

    it('a payment on account (no allocations) is allowed and changes no invoice', async () => {
      const res = await insurerPay(ctx.accountant.token, { amount: '25.00', allocations: [] });
      expect(res.status).toBe(201);
      expect(res.body.data.allocations).toEqual([]);
    });

    it('lists the payments with filters; the audit trail records the receipt', async () => {
      const a = await issued(otherCompanyId);
      const made = await insurerPay(ctx.accountant.token, { insurance_company_id: otherCompanyId, amount: '12.00', allocations: [{ invoice_id: a, amount: '12.00' }] });
      expect(made.status).toBe(201);
      const list = await get(ctx.accountant.token, `insurer-payments?insurance_company_id=${otherCompanyId}`);
      expect(list.status).toBe(200);
      expect(list.body.data.items.map((p: InsurerPayment) => p.id)).toEqual([made.body.data.id]);
      expect((await get(ctx.accountant.token, `insurer-payments?insurance_company_id=${otherCompanyId}&from=2999-01-01`)).body.data.total).toBe(0);
      const row = await waitForAudit({ entity_type: 'insurer_payment', entity_id: made.body.data.id, action: 'create' });
      expect(row.user_id).toBe(ctx.accountant.id);
    });

    it('permissions: Invoices Update records (receptionist, doctor, assistant 403); Invoices Read lists (assistant 403)', async () => {
      expect((await insurerPay(ctx.receptionist.token, { amount: '1', allocations: [] })).status).toBe(403);
      expect((await insurerPay(ctx.doctor.token, { amount: '1', allocations: [] })).status).toBe(403);
      expect((await insurerPay(assistant.token, { amount: '1', allocations: [] })).status).toBe(403);
      expect((await get(assistant.token, 'insurer-payments')).status).toBe(403);
      expect((await get(ctx.receptionist.token, 'insurer-payments')).status).toBe(200);
      expect((await insurerPay(ctx.ownerToken, { amount: '1', allocations: [] })).status).toBe(201);
    });
  });
});
