import { randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * Audit FIN-13 / C5-13 (owner decision D6): a patient payment carries an `Idempotency-Key`. The same key with the same request replays
 * the first payment (nothing recorded twice, also when two requests race); the same key with another request is 409; the key is kept 24 h.
 * Requests without a key behave as before.
 */
describe('billing: payment idempotency key (FIN-13)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}, key?: string) => {
    const r = request(app).post(`/api/v1/${url}`).set(bearer(token));
    return (key ? r.set('Idempotency-Key', key) : r).send(body);
  };
  const pay = (id: string, body: Record<string, unknown>, key?: string) => post(ctx.receptionist.token, `invoices/${id}/payments`, body, key);
  const countOf = (invoiceId: string) => prisma.payment.count({ where: { invoice_id: invoiceId, kind: 'payment' } });

  /** An issued invoice for one 100.00 line; 15 % VAT makes it 115.00. */
  const issued = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-IDM-${seq}`, first_name: 'Idem', last_name: `Patient${seq}`, phone: `+9665000131${String(seq).padStart(2, '0')}` },
    });
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return draft.body.data.id as string;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('the same key and request twice records one payment and answers the same payment both times', async () => {
    const id = await issued();
    const key = randomUUID();
    const first = await pay(id, { amount: '50.00', payment_method: 'cash' }, key);
    expect(first.status).toBe(201);
    const again = await pay(id, { amount: 50, payment_method: 'cash' }, key);
    expect(again.status).toBe(201);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(again.body.data.payment_number).toBe(first.body.data.payment_number);
    expect(await countOf(id)).toBe(1);
    expect(again.body.data.invoice).toMatchObject({ patient_balance: '65.00' });
    const notices = await prisma.notification.findMany({
      where: { event_key: `visit-activity:payment:${first.body.data.id}` },
    });
    expect(notices.map(({ user_id }) => user_id)).toContain(ctx.userId);
    expect(notices.filter(({ user_id }) => user_id === ctx.userId)).toHaveLength(1);
    expect(notices.map(({ user_id }) => user_id)).not.toContain(ctx.receptionist.id);
    expect(notices[0].params).toEqual({ patient: { name: expect.any(String), name_ar: null } });
  });

  it('four parallel requests with one key record exactly one payment', async () => {
    const id = await issued();
    const key = randomUUID();
    const all = await Promise.all([1, 2, 3, 4].map(() => pay(id, { amount: '40.00', payment_method: 'card' }, key)));
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(all.map((r) => r.body.data.id)).size).toBe(1);
    expect(await countOf(id)).toBe(1);
  });

  it('the same key with another amount, method or invoice is refused (409) and records nothing', async () => {
    const id = await issued();
    const other = await issued();
    const key = randomUUID();
    expect((await pay(id, { amount: '30.00', payment_method: 'cash' }, key)).status).toBe(201);
    for (const [target, body] of [[id, { amount: '31.00', payment_method: 'cash' }], [id, { amount: '30.00', payment_method: 'card' }], [other, { amount: '30.00', payment_method: 'cash' }]] as const) {
      const res = await pay(target, body, key);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('billing.idempotency_key_reused'));
    }
    expect(await countOf(id)).toBe(1);
    expect(await countOf(other)).toBe(0);
  });

  it('without a key two identical requests are two payments, as before', async () => {
    const id = await issued();
    expect((await pay(id, { amount: '10.00', payment_method: 'cash' })).status).toBe(201);
    expect((await pay(id, { amount: '10.00', payment_method: 'cash' })).status).toBe(201);
    expect(await countOf(id)).toBe(2);
  });

  it('a key older than 24 hours is free again: the next use records a new payment', async () => {
    const id = await issued();
    const key = randomUUID();
    const first = await pay(id, { amount: '20.00', payment_method: 'cash' }, key);
    expect(first.status).toBe(201);
    await prisma.payment.update({ where: { id: first.body.data.id }, data: { created_at: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    const again = await pay(id, { amount: '20.00', payment_method: 'cash' }, key);
    expect(again.status).toBe(201);
    expect(again.body.data.id).not.toBe(first.body.data.id);
    expect(await countOf(id)).toBe(2);
  });

  it('a malformed key is a validation error (422) and nothing is recorded', async () => {
    const id = await issued();
    expect((await pay(id, { amount: '10.00', payment_method: 'cash' }, 'short')).status).toBe(422);
    expect((await pay(id, { amount: '10.00', payment_method: 'cash' }, 'has spaces in it ok')).status).toBe(422);
    expect(await countOf(id)).toBe(0);
  });
});
