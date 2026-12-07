import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface InvoiceBody { id: string; status: string; insurer_balance: string; insurer_paid: string }

/**
 * Audit C5-17 (owner decision D15): an insurer payment is reversed, never deleted - a reason, its allocations returned to their
 * invoices (the insurer balance rises again, the status is re-settled), audited, once only, and reversed money leaves the reports.
 */
describe('billing: reversing an insurer payment (C5-17)', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let companyId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, `invoices/${id}`)).body.data as InvoiceBody;

  /** An issued invoice for one 100.00 line: the patient owes 23.00, the insurer 92.00. */
  const issued = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-REV-${seq}`, first_name: 'Rev', last_name: `Patient${seq}`, national_id: `21002${String(seq).padStart(5, '0')}`, national_id_type: 'iqama', phone: `+9665000161${String(seq).padStart(2, '0')}` },
    });
    const set = await request(app).put(`/api/v1/patients/${patient.id}/coverage`).set(bearer(ctx.ownerToken)).send({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20 });
    expect(set.status).toBe(200);
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Crown', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return draft.body.data.id as string;
  };
  const insurerPay = (body: Record<string, unknown>) => post(ctx.accountant.token, 'insurer-payments', { insurance_company_id: companyId, payment_date: today(), method: 'bank_transfer', ...body });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Reversal Insurer' } })).id;
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    await prisma.accountingBook.create({ data: {
      organization_id: ctx.organizationId, currency: organization.currency, minor_digits: 2, timezone: organization.timezone,
      fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'fifo', activated_at: new Date(),
    } });
  });
  afterAll(disconnectDb);

  it('gives the allocations back: the insurer balance rises again and the invoice is re-settled; the payment is kept, marked and audited', async () => {
    const a = await issued();
    const b = await issued();
    const paid = await insurerPay({ amount: '150.00', allocations: [{ invoice_id: a, amount: '92.00' }, { invoice_id: b, amount: '58.00' }] });
    expect(paid.status).toBe(201);
    expect(await invoiceOf(a)).toMatchObject({ insurer_balance: '0.00', insurer_paid: '92.00' });
    const res = await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'Bank returned the transfer' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.insurer_payment_reversed'));
    expect(res.body.data).toMatchObject({ id: paid.body.data.id, reversal_reason: 'Bank returned the transfer' });
    expect(res.body.data.reversed_at).not.toBeNull();
    expect(await invoiceOf(a)).toMatchObject({ insurer_balance: '92.00', insurer_paid: '0.00' });
    expect(await invoiceOf(b)).toMatchObject({ insurer_balance: '92.00', insurer_paid: '0.00' });
    const row = await prisma.insurerPayment.findUniqueOrThrow({ where: { id: paid.body.data.id }, include: { allocations: true } });
    expect(row.reversed_by).toBe(ctx.accountant.id);
    expect(row.allocations).toHaveLength(2);
    const entry = await waitForAudit({ entity_type: 'insurer_payment', entity_id: paid.body.data.id, action: 'update' });
    expect(entry.changes).toMatchObject({ reversal_reason: { after: 'Bank returned the transfer' } });
    const movements = await prisma.accountingSourceEvent.findMany({
      where: { organization_id: ctx.organizationId, source_kind: 'insurer_payment', source_id: paid.body.data.id },
      orderBy: { source_version: 'asc' },
    });
    expect(movements).toHaveLength(2);
    expect(movements[1]).toMatchObject({ source_version: 2, predecessor_id: movements[0].id,
      payload: expect.objectContaining({ reversal: true, allocations: expect.arrayContaining([expect.objectContaining({ branch_id: ctx.branchId })]) }) });
  });

  // The remedy the Help and the runbook name: a wrong split is fixed by reversing the payment and recording it again with another split.
  it('reverse and re-record with a different split: both invoices come out right, and nothing is double counted', async () => {
    const a = await issued();
    const b = await issued();
    const untouched = await invoiceOf(await issued());
    const first = await insurerPay({ amount: '150.00', allocations: [{ invoice_id: a, amount: '92.00' }, { invoice_id: b, amount: '58.00' }] });
    expect(first.status).toBe(201);
    expect((await post(ctx.accountant.token, `insurer-payments/${first.body.data.id}/reverse`, { reason: 'Allocated to the wrong invoices' })).status).toBe(200);
    // after the reversal both invoices are exactly as if nothing had been paid
    expect(await invoiceOf(a)).toMatchObject({ insurer_balance: '92.00', insurer_paid: '0.00', status: untouched.status });
    expect(await invoiceOf(b)).toMatchObject({ insurer_balance: '92.00', insurer_paid: '0.00', status: untouched.status });
    // the same cash again, split the other way: 50.00 to a, 92.00 to b (the remaining 8.00 stays on account)
    const second = await insurerPay({ amount: '150.00', allocations: [{ invoice_id: a, amount: '50.00' }, { invoice_id: b, amount: '92.00' }] });
    expect(second.status).toBe(201);
    const after = { a: await invoiceOf(a), b: await invoiceOf(b) };
    expect(after.a).toMatchObject({ insurer_balance: '42.00', insurer_paid: '50.00' });
    expect(after.b).toMatchObject({ insurer_balance: '0.00', insurer_paid: '92.00' });
    expect(after.a.status).toBe(untouched.status); // an insurer payment moves the insurer balance, not the invoice status
    expect(after.b.status).toBe(untouched.status);
    // the reversed payment still holds its original allocations (the record is kept); only the live one counts
    const kept = await prisma.insurerPayment.findUniqueOrThrow({ where: { id: first.body.data.id }, include: { allocations: true } });
    expect(kept.allocations).toHaveLength(2);
    expect(kept.reversed_at).not.toBeNull();
  });

  it('is refused the second time (409), without a reason (422) and for another role or an unknown payment', async () => {
    const id = await issued();
    const paid = await insurerPay({ amount: '40.00', allocations: [{ invoice_id: id, amount: '40.00' }] });
    expect((await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, {})).status).toBe(422);
    expect((await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'no' })).status).toBe(422);
    expect((await post(assistant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'Not allowed' })).status).toBe(403);
    expect((await post(ctx.accountant.token, `insurer-payments/6f1d2c3b-0000-4000-8000-000000000000/reverse`, { reason: 'Unknown' })).status).toBe(404);
    expect((await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'Returned' })).status).toBe(200);
    const again = await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'Returned again' });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msg('billing.insurer_payment_reversed'));
    expect(await invoiceOf(id)).toMatchObject({ insurer_balance: '92.00' });
  });

  it('a payment on account (no allocations) is reversed too, and a reversed payment no longer counts as received', async () => {
    const before = await prisma.insurerPayment.count({ where: { reversed_at: null } });
    const paid = await insurerPay({ amount: '25.00' });
    expect(paid.status).toBe(201);
    expect((await post(ctx.accountant.token, `insurer-payments/${paid.body.data.id}/reverse`, { reason: 'Entered twice' })).status).toBe(200);
    expect(await prisma.insurerPayment.count({ where: { reversed_at: null } })).toBe(before);
  });
});
