import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { addDays } from '../../src/shared/time';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * Audit C5-19 (owner decision D5): a payment is dated today or up to 7 days back by any Payments Create holder, never in the future; an
 * older date needs a full-scope grant and a reason (kept in the notes). The collections reads already flag every back-dated row.
 */
describe('billing: the payment date (C5-19)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  /** An issued invoice of 115.00 (one 100.00 line + 15 % VAT). */
  const issued = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-PDT-${seq}`, first_name: 'Date', last_name: `Patient${seq}`, phone: `+9665000141${String(seq).padStart(2, '0')}` },
    });
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return draft.body.data.id as string;
  };
  const pay = (invoiceId: string, extra: Record<string, unknown>, token = ctx.receptionist.token) =>
    post(token, `invoices/${invoiceId}/payments`, { amount: '10.00', payment_method: 'cash', ...extra });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('refuses a future date (422) and records nothing', async () => {
    const id = await issued();
    const res = await pay(id, { payment_date: addDays(today(), 1) });
    expect(res.status).toBe(422);
    expect(await prisma.payment.count({ where: { invoice_id: id } })).toBe(0);
  });

  it('takes today and every day up to 7 days back without a reason', async () => {
    const id = await issued();
    for (const back of [0, 3, 7]) {
      const res = await pay(id, { payment_date: addDays(today(), -back) });
      expect([back, res.status]).toEqual([back, 201]);
    }
  });

  it('an older date needs a reason (422 without), and the reason is kept in the payment\'s notes', async () => {
    const id = await issued();
    const date = addDays(today(), -8);
    expect((await pay(id, { payment_date: date })).status).toBe(422);
    expect((await pay(id, { payment_date: date, date_reason: '  ' })).status).toBe(422);
    const ok = await pay(id, { payment_date: date, date_reason: 'Paid on Thursday, entered after the audit', notes: 'Cash' }, ctx.accountant.token);
    expect(ok.status).toBe(201);
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: ok.body.data.id } });
    expect(row.notes).toBe('Cash — Back-dated: Paid on Thursday, entered after the audit');
  });

  it('no date means today', async () => {
    const id = await issued();
    const res = await pay(id, {});
    expect(res.status).toBe(201);
  });
});
