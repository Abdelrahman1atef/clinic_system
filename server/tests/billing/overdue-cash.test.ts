import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { parseDate } from '../../src/shared/time';
import { markOverdueForJob } from '../../src/modules/billing/billing.service';
import { dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface CashSummary {
  date: string;
  currency: string;
  by_method: { method: string; received: string; refunded: string; net: string }[];
  by_receiver: { receiver: { id: string }; received: string; refunded: string; net: string }[];
  refunds: { id: string; amount: string; payment_method: string }[];
  payments: { id: string; amount: string }[];
  total_received: string;
  total_refunded: string;
  net: string;
}

/**
 * 022 US9 (MVP v1.17 §12 rule 23): an invoice past its due date with a patient balance is overdue, paid in part or not — marked lazily on read and by the hourly
 * job (`markOverdueForJob`, called directly here: the job never starts under Jest) — and goes back to paid when settled. The daily
 * cash summary totals the day's payments by method and receiver with the refunds apart.
 */
describe('billing: overdue and the daily cash summary', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));

  const issued = async (price = 100) => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-OVD-${seq}`, first_name: 'Over', last_name: `Due${seq}`, phone: `+9665000093${String(seq).padStart(2, '0')}` } });
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: price }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return draft.body.data.id as string;
  };
  const dueOn = (id: string, day: string) => prisma.invoice.update({ where: { id }, data: { due_date: parseDate(day) } });
  const statusOf = async (id: string) => (await prisma.invoice.findUniqueOrThrow({ where: { id } })).status;
  const pay = (token: string, id: string, body: Record<string, unknown>) => post(token, `invoices/${id}/payments`, { payment_method: 'cash', ...body });
  const summary = async (token = ctx.accountant.token, query = '') => get(token, `billing/cash-summary${query}`);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  describe('overdue', () => {
    it('the job marks an issued invoice past its due date and leaves the others alone', async () => {
      const late = await issued();
      const onTime = await issued();
      const noDue = await issued();
      await dueOn(late, dayFromToday(-1));
      await dueOn(onTime, today());
      await prisma.invoice.update({ where: { id: noDue }, data: { due_date: null } });

      const changed = await markOverdueForJob();
      expect(changed).toBeGreaterThanOrEqual(1);
      expect(await statusOf(late)).toBe('overdue');
      expect(await statusOf(onTime)).toBe('issued');
      expect(await statusOf(noDue)).toBe('issued');
      expect(await markOverdueForJob()).toBe(0);
    });

    it('marks lazily on list and detail reads, without the job', async () => {
      const a = await issued();
      await dueOn(a, dayFromToday(-3));
      const list = await get(ctx.accountant.token, 'invoices?overdue=true');
      expect(list.status).toBe(200);
      expect(list.body.data.items.map((i: { id: string }) => i.id)).toContain(a);
      expect(await statusOf(a)).toBe('overdue');

      const b = await issued();
      await dueOn(b, dayFromToday(-2));
      const detail = await get(ctx.accountant.token, `invoices/${b}`);
      expect(detail.body.data.status).toBe('overdue');
    });

    it('marks a partially paid invoice past due too; a part payment keeps it overdue, a full one makes it paid', async () => {
      const partly = await issued(200);
      expect((await pay(ctx.accountant.token, partly, { amount: '50.00' })).status).toBe(201);
      await dueOn(partly, dayFromToday(-5));
      await markOverdueForJob();
      expect(await statusOf(partly)).toBe('overdue');
      expect((await pay(ctx.accountant.token, partly, { amount: '30.00' })).status).toBe(201);
      expect(await statusOf(partly)).toBe('overdue');
      const rest = await get(ctx.accountant.token, `invoices/${partly}`);
      expect((await pay(ctx.accountant.token, partly, { amount: rest.body.data.patient_balance })).status).toBe(201);
      expect(await statusOf(partly)).toBe('paid');

      const late = await issued(100);
      await dueOn(late, dayFromToday(-5));
      await markOverdueForJob();
      expect(await statusOf(late)).toBe('overdue');
      const full = await get(ctx.accountant.token, `invoices/${late}`);
      const paid = await pay(ctx.accountant.token, late, { amount: full.body.data.patient_balance });
      expect(paid.status).toBe(201);
      expect(await statusOf(late)).toBe('paid');
    });
  });

  describe('cash summary', () => {
    it('totals the day by method and receiver, with refunds listed apart', async () => {
      // The overdue tests above took payments today; move them to the day before so this day starts empty.
      await prisma.payment.updateMany({ data: { payment_date: parseDate(dayFromToday(-1)) } });
      const a = await issued(100);
      const b = await issued(100);
      const cash = await pay(ctx.accountant.token, a, { amount: '30.00' });
      expect(cash.status).toBe(201);
      expect((await pay(ctx.accountant.token, b, { amount: '20.00', payment_method: 'card' })).status).toBe(201);
      expect((await pay(ctx.receptionist.token, b, { amount: '10.00' })).status).toBe(201);
      const refund = await post(ctx.accountant.token, `payments/${cash.body.data.id}/refund`, { amount: '5.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
      expect(refund.status).toBe(201);

      const res = await summary();
      expect(res.status).toBe(200);
      const s = res.body.data as CashSummary;
      expect(s.date).toBe(today());
      expect(s.currency).toBeTruthy();
      const method = (m: string) => s.by_method.find((x) => x.method === m);
      expect(method('cash')).toMatchObject({ received: '40.00', refunded: '5.00', net: '35.00' });
      expect(method('card')).toMatchObject({ received: '20.00', refunded: '0.00', net: '20.00' });
      const byUser = (id: string) => s.by_receiver.find((x) => x.receiver.id === id);
      expect(byUser(ctx.accountant.id)).toMatchObject({ received: '50.00' });
      expect(byUser(ctx.receptionist.id)).toMatchObject({ received: '10.00', refunded: '0.00' });
      expect(s.total_received).toBe('60.00');
      expect(s.total_refunded).toBe('5.00');
      expect(s.net).toBe('55.00');
      expect(s.refunds).toHaveLength(1);
      expect(s.refunds[0]).toMatchObject({ amount: '5.00', payment_method: 'cash' });
      expect(s.payments).toHaveLength(3);
    });

    it('answers an empty day with zero totals, filters by branch (unknown 404), and validates its query', async () => {
      const empty = await summary(ctx.accountant.token, `?date=${dayFromToday(-400)}`);
      expect(empty.status).toBe(200);
      expect(empty.body.data).toMatchObject({ total_received: '0.00', total_refunded: '0.00', net: '0.00', by_method: [], by_receiver: [] });
      const branch = await summary(ctx.accountant.token, `?branch_id=${ctx.branchId}&date=${dayFromToday(-1)}`);
      // The overdue tests' payments: 50 + 30 + 150 on one invoice and 115 on another.
      expect(branch.body.data.total_received).toBe('345.00');
      expect((await summary(ctx.accountant.token, '?branch_id=00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await summary(ctx.accountant.token, '?date=nope')).status).toBe(422);
    });

    it('needs payments:read', async () => {
      expect((await summary(assistant.token)).status).toBe(403);
      expect((await summary(ctx.receptionist.token)).status).toBe(200);
      expect((await request(app).get('/api/v1/billing/cash-summary')).status).toBe(401);
    });
  });
});
