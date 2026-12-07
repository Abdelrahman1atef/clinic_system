import request from 'supertest';
import app from '../../src/app';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';

interface DoctorRow { provider: { id: string }; billed: string; credit_notes: string; net_billed: string; collected_patients: string }
interface ByDoctor { rows: DoctorRow[]; totals: { billed: string; credit_notes: string; net_billed: string; collected_patients: string; collected: string } }

/**
 * 066 (MVP v1.65 §12 rule 49 (e), FR-006, T016): a settlement's credit note is net billed of the original invoice's provider on
 * the note's own day, its refund leaves collections on the refund's day, and applying credit to another invoice moves no
 * collection, no provider income and no cash custody.
 */
describe('v1.65 rule 49 (e): settlements in net billed and collections', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  const post = (path: string, body: Record<string, unknown> = {}, token = ctx.accountant.token) =>
    request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const byDoctor = async (from: string, to: string) => {
    const res = await request(app).get(`/api/v1/reports/revenue/by-doctor?from=${from}&to=${to}&fresh=true`).set(bearer(ctx.ownerToken));
    expect(res.status).toBe(200);
    const { generated_at: _generatedAt, ...figures } = res.body.data as ByDoctor & { generated_at: string };
    return figures as ByDoctor;
  };
  const doctorRow = (data: ByDoctor) => data.rows.find((row) => row.provider.id === ctx.doctor.id);
  const income = async () => {
    const res = await request(app).get(`/api/v1/billing/provider-income?provider_id=${ctx.doctor.id}&from=${today()}&to=${today()}`)
      .set(bearer(ctx.accountant.token));
    expect(res.status).toBe(200);
    return res.body.data as { billed: string; credit_notes: string; net_billed: string; collected: string };
  };
  const collections = async () => {
    const res = await request(app).get(`/api/v1/billing/collections?date=${today()}`).set(bearer(ctx.accountant.token));
    expect(res.status).toBe(200);
    const { generated_at: _generatedAt, ...figures } = res.body.data as Record<string, unknown>;
    return figures;
  };

  /** The fixture doctor's completed visit with one 100.00 service (115.00 with VAT), issued yesterday and paid in cash today. */
  const paidVisitInvoice = async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Pain' });
    expect((await post(`encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' }, ctx.doctor.token)).status).toBe(201);
    const done = await post(`encounters/${visit.id}/complete`, {}, ctx.doctor.token);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    expect((await post(`invoices/${invoiceId}/issue`)).status).toBe(200);
    const yesterday = dayFromToday(-1);
    await prisma.invoice.update({ where: { id: invoiceId }, data: { issued_at: new Date(`${yesterday}T09:00:00.000Z`), invoice_date: parseDate(yesterday) } });
    const receipt = await post(`invoices/${invoiceId}/payments`, { amount: '115.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    return { invoiceId, receiptId: receipt.body.data.id as string };
  };

  it('nets the note against the original provider on its day and the refund against collections on its day', async () => {
    const { invoiceId, receiptId } = await paidVisitInvoice();
    const before = doctorRow(await byDoctor(today(), today()));
    expect(before).toMatchObject({ billed: '0.00', credit_notes: '0.00', collected_patients: '115.00' });

    const settled = await post(`invoices/${invoiceId}/settlements`, {
      source: { kind: 'post_payment_discount', amount: '23.00', reason: 'Approved price adjustment' },
      disposition: { kind: 'refund', allocations: [{ payment_id: receiptId, amount: '23.00' }] },
    }).set('Idempotency-Key', 'report-settlement-01');
    expect(settled.status).toBe(201);

    expect(doctorRow(await byDoctor(today(), today()))).toMatchObject({
      billed: '0.00', credit_notes: '23.00', net_billed: '-23.00', collected_patients: '92.00',
    });
    expect(doctorRow(await byDoctor(dayFromToday(-1), dayFromToday(-1)))).toMatchObject({
      billed: '115.00', credit_notes: '0.00', net_billed: '115.00', collected_patients: '0.00',
    });
    expect(await income()).toMatchObject({ credit_notes: '23.00', net_billed: '-23.00', collected: '92.00' });
  });

  it('applies credit without changing collections, provider income or cash custody', async () => {
    const { invoiceId } = await paidVisitInvoice();
    const retained = await post(`invoices/${invoiceId}/settlements`, {
      source: { kind: 'post_payment_discount', amount: '23.00', reason: 'Approved price adjustment' }, disposition: { kind: 'retain' },
    }).set('Idempotency-Key', 'report-settlement-02');
    expect(retained.status).toBe(201);
    const draft = await post('invoices', { patient_id: ctx.patientId, items: [{ description: 'Mouth guard', unit_price: '100.00' }] });
    expect(draft.status).toBe(201);
    const target = draft.body.data.id as string;
    expect((await post(`invoices/${target}/issue`)).status).toBe(200);

    const reportBefore = await byDoctor(today(), today());
    const incomeBefore = await income();
    const cashBefore = await collections();
    const applied = await post(`invoices/${invoiceId}/settlements`, {
      source: { kind: 'existing_credit', reason: 'Apply retained patient credit to treatment invoice' }, disposition: { kind: 'apply', invoice_id: target, amount: '23.00' },
    }).set('Idempotency-Key', 'report-settlement-03');
    expect(applied.status).toBe(201);

    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: target } })).patient_balance.toString()).toBe('92');
    expect(await byDoctor(today(), today())).toEqual(reportBefore);
    expect(await income()).toEqual(incomeBefore);
    expect(await collections()).toEqual(cashBefore);
  });
});
