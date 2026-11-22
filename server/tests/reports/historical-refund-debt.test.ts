import request from 'supertest';
import app from '../../src/app';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';

describe('v1.65 rule 49: owner review of historical refunds', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  const post = (path: string, body = {}) =>
    request(app).post(`/api/v1/${path}`).set(bearer(ctx.accountant.token)).send(body);

  const report = (token: string) => request(app).get('/api/v1/reports/historical-refund-debt').set(bearer(token))
    .query({ branch_id: ctx.branchId, from: today(), to: today() });

  it('finds debt a historical refund reopened even when the invoice was paid again', async () => {
    const draft = await post('invoices', { patient_id: ctx.patientId, items: [{ description: 'Treatment', unit_price: '100.00' }] });
    expect(draft.status).toBe(201);
    const invoiceId = draft.body.data.id as string;
    expect((await post(`invoices/${invoiceId}/issue`)).status).toBe(200);
    const receipt = await post(`invoices/${invoiceId}/payments`, { amount: '115.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    const refund = await post(`payments/${receipt.body.data.id}/refund`, {
      amount: '20.00', refund_kind: 'payment_error', reason: 'Historical fixture',
    });
    expect(refund.status).toBe(201);
    const refundId = refund.body.data.id as string;
    await prisma.payment.update({ where: { id: refundId }, data: { refund_kind: null } });
    expect((await post(`invoices/${invoiceId}/payments`, { amount: '20.00', payment_method: 'card' })).status).toBe(201);

    const before = await prisma.payment.findMany({ where: { invoice_id: invoiceId }, orderBy: { id: 'asc' } });
    expect((await report(ctx.accountant.token)).status).toBe(403);
    const result = await report(ctx.ownerToken);
    expect(result.status).toBe(200);
    expect(result.body.data.items).toContainEqual(expect.objectContaining({
      invoice_id: invoiceId, refund_id: refundId, finding: 'reopened_debt',
      patient_balance_before: '0.00', patient_balance_after: '20.00', current_outstanding: '0.00',
    }));
    expect(await prisma.payment.findMany({ where: { invoice_id: invoiceId }, orderBy: { id: 'asc' } })).toEqual(before);

    const original = before.find((payment) => payment.id === receipt.body.data.id);
    if (!original) throw new Error('Missing receipt');
    await prisma.payment.update({ where: { id: refundId }, data: { created_at: original.created_at } });
    const tied = await report(ctx.ownerToken);
    expect(tied.body.data.items).toContainEqual(expect.objectContaining({
      refund_id: refundId, finding: 'inconclusive', patient_balance_before: null, patient_balance_after: null,
    }));
    await prisma.payment.update({ where: { id: refundId }, data: { refund_kind: 'payment_error' } });
    expect((await report(ctx.ownerToken)).body.data.items).toEqual([]);
  });
});
