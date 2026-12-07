import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { seedCycleContext, startVisit, dayFromToday, type CycleContext } from '../cycle/fixtures';

interface Count {
  id: string;
  state: 'baseline' | 'balanced' | 'open' | 'reviewed' | 'voided';
  is_baseline: boolean;
  period_from: string | null;
  counted_at: string;
  opening_amount: string | null;
  cash_received: string | null;
  cash_refunded: string | null;
  expected_amount: string | null;
  counted_amount: string;
  handed_over_amount: string;
  float_amount: string;
  difference: string | null;
  cashier: { id: string };
  counted_by: { id: string };
  resolution: { resolution: string; note: string } | null;
  voided: { reason: string } | null;
  custody_movements: { id: string; kind: string; amount: string; recorded_at: string; reason: string }[];
}
interface Position {
  baseline: boolean;
  opening_amount: string | null;
  cash_received: string | null;
  cash_refunded: string | null;
  cash_custody_outflow?: string;
  expected_amount: string | null;
  non_cash: { method: string; received: string; refunded: string }[];
  period_from: string | null;
}

/**
 * v1.63.13 (MVP §12 rule 47, §21 Billing 64-77): the cash count - a baseline first, then expected cash (opening + cash received - cash refunded by the cashier in the branch, by the
 * recorded instant) against the counted cash; a difference is open until a reviewer decides; the latest count can be voided by the Owner.
 */
describe('billing: the cash count (§12 rule 47)', () => {
  let ctx: CycleContext;
  let invoiceId: string;
  let admin: { userId: string; token: string };
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const pay = async (token: string, amount: string, method = 'cash', extra: Record<string, unknown> = {}) => {
    const res = await post(token, `invoices/${invoiceId}/payments`, { amount, payment_method: method, ...extra });
    expect(res.status).toBe(201);
    return res.body.data as { id: string };
  };
  const count = (token: string, cashier: string, counted: string, handed: string, note?: string) =>
    post(token, 'cash-counts', { cashier_id: cashier, branch_id: ctx.branchId, counted_amount: counted, handed_over_amount: handed, ...(note ? { note } : {}) });
  const counted = async (token: string, cashier: string, c: string, h: string): Promise<Count> => {
    const res = await count(token, cashier, c, h);
    if (res.status !== 201) throw new Error(`cash count failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const position = async (token: string, cashier: string): Promise<Position> => {
    const res = await get(token, `billing/cash-position?cashier_id=${cashier}&branch_id=${ctx.branchId}`);
    if (res.status !== 200) throw new Error(`cash position failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const holdCustody = async (cashierId: string) => {
    const key = `custody:${ctx.organizationId}:${cashierId}:${ctx.branchId}`;
    let release!: () => void;
    let acquired!: () => void;
    const ready = new Promise<void>((resolve) => { acquired = resolve; });
    const done = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      acquired();
      await new Promise<void>((resolve) => { release = resolve; });
    }, { timeout: 30_000 });
    await ready;
    return { release: () => release(), done };
  };
  const waitForCustodyWaiters = async (expected: number) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*)::bigint AS count FROM pg_locks
        WHERE locktype = 'advisory' AND granted = false
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      if (Number(rows[0]?.count ?? 0n) >= expected) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for ${expected} cashier custody lock waiter(s)`);
  };
  /** A fresh cashier holding the given role, so every scenario starts with no count of theirs. */
  const cashier = async (role: 'receptionist' | 'admin' | 'accountant' = 'receptionist') => {
    seq += 1;
    return createUserWithRoles(app, ctx, [role], `cash-${role}-${seq}@test.clinic`);
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-CASH-1', first_name: 'Cash', last_name: 'Patient', phone: '+966500009511' } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Big job', unit_price: '10000.00' })).status).toBe(201);
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    invoiceId = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    admin = await cashier('admin');
  });
  afterAll(disconnectDb);

  it('the first count of a cashier is a baseline: it fixes the float, compares nothing and is never open', async () => {
    const c = await cashier();
    await pay(c.token, '50.00'); // cash collected long before anybody counted
    await pay(c.token, '20.00', 'card', { reference_number: 'R-1' });
    const before = await position(ctx.accountant.token, c.userId);
    expect(before).toMatchObject({ baseline: true, expected_amount: null, opening_amount: null, cash_received: null });

    const b = await counted(ctx.accountant.token, c.userId, '45.00', '15.00');
    expect(b).toMatchObject({ state: 'baseline', is_baseline: true, period_from: null, opening_amount: null, cash_received: null, cash_refunded: null, expected_amount: null, difference: null, float_amount: '30.00' });
    expect(b.cashier.id).toBe(c.userId);
    expect(b.counted_by.id).toBe(ctx.accountant.id);
    // A baseline can neither be reviewed nor appear among the open differences.
    expect((await post(ctx.ownerToken, `cash-counts/${b.id}/review`, { resolution: 'accepted', note: 'Baseline' })).status).toBe(409);
    const open = await get(ctx.ownerToken, `cash-counts?cashier_id=${c.userId}&open=true`);
    expect(open.body.data.total).toBe(0);
  });

  it('expected cash is opening + cash received - cash refunded; card, transfer and other methods are shown but never custody', async () => {
    const c = await cashier();
    await counted(ctx.accountant.token, c.userId, '30.00', '0.00'); // baseline, float 30.00
    await pay(c.token, '30.00');
    await pay(c.token, '10.00', 'card', { reference_number: 'R-2' });
    await pay(c.token, '5.00', 'bank_transfer', { reference_number: 'T-1' });
    const p = await position(ctx.accountant.token, c.userId);
    expect(p).toMatchObject({ baseline: false, opening_amount: '30.00', cash_received: '30.00', cash_refunded: '0.00', expected_amount: '60.00' });
    expect(p.non_cash.map((m) => `${m.method}:${m.received}`)).toEqual(['bank_transfer:5.00', 'card:10.00']);

    const shortage = await counted(ctx.accountant.token, c.userId, '55.00', '55.00');
    expect(shortage).toMatchObject({ state: 'open', opening_amount: '30.00', cash_received: '30.00', expected_amount: '60.00', counted_amount: '55.00', difference: '-5.00', float_amount: '0.00' });
    expect(shortage.period_from).not.toBeNull();
    const open = await get(ctx.ownerToken, `cash-counts?cashier_id=${c.userId}&open=true`);
    expect(open.body.data.items.map((i: Count) => i.id)).toEqual([shortage.id]);
    // The next period starts from the float this count left (0.00).
    expect(await position(ctx.accountant.token, c.userId)).toMatchObject({ opening_amount: '0.00', cash_received: '0.00', expected_amount: '0.00' });
  });

  it('nobody counts their own cash - an Accountant who collects is counted by someone else; the Owner may count themselves', async () => {
    const acc = await cashier('accountant');
    await pay(acc.token, '10.00');
    const own = await count(acc.token, acc.userId, '10.00', '0.00');
    expect(own.status).toBe(403);
    expect(await prisma.cashCount.count({ where: { cashier_id: acc.userId } })).toBe(0);
    expect((await counted(ctx.ownerToken, acc.userId, '10.00', '0.00')).state).toBe('baseline'); // someone else counts them
    expect((await counted(ctx.ownerToken, ctx.userId, '0.00', '0.00')).state).toBe('baseline'); // the Owner counts their own drawer
  });

  it('a balanced count is final; the hand-over cannot exceed the count; amounts keep the currency digits', async () => {
    const c = await cashier();
    await counted(ctx.accountant.token, c.userId, '0.00', '0.00');
    await pay(c.token, '12.00');
    const balanced = await counted(ctx.accountant.token, c.userId, '12.00', '2.00');
    expect(balanced).toMatchObject({ state: 'balanced', difference: '0.00', float_amount: '10.00' });
    expect((await post(ctx.ownerToken, `cash-counts/${balanced.id}/review`, { resolution: 'accepted', note: 'Nothing to say' })).status).toBe(409);
    const over = await count(ctx.accountant.token, c.userId, '5.00', '6.00');
    expect(over.status).toBe(422);
    expect((await count(ctx.accountant.token, c.userId, '5.001', '0.00')).status).toBe(422);
    expect((await count(ctx.accountant.token, c.userId, '-1', '0')).status).toBe(422);
  });

  it('a back-dated payment counts in the period it was recorded in', async () => {
    const c = await cashier();
    await counted(ctx.accountant.token, c.userId, '0.00', '0.00');
    await pay(c.token, '11.00', 'cash', { payment_date: dayFromToday(-3) });
    expect(await position(ctx.accountant.token, c.userId)).toMatchObject({ cash_received: '11.00', expected_amount: '11.00' });
  });

  it('a refund lowers the custody of whoever records it, never the original collector; the expected cash may be negative', async () => {
    const collector = await cashier();
    const refunder = await cashier('accountant');
    const original = await pay(collector.token, '40.00');
    await counted(ctx.accountant.token, collector.userId, '0.00', '0.00');
    await counted(ctx.ownerToken, refunder.userId, '0.00', '0.00');
    const refund = await post(refunder.token, `payments/${original.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
    expect(refund.status).toBe(201);
    expect(await position(ctx.ownerToken, refunder.userId)).toMatchObject({ cash_received: '0.00', cash_refunded: '10.00', expected_amount: '-10.00' });
    expect(await position(ctx.ownerToken, collector.userId)).toMatchObject({ cash_refunded: '0.00', expected_amount: '0.00' });
    // The refunder's drawer holds nothing: a surplus of 10.00 against the negative expected amount.
    const c = await counted(ctx.ownerToken, refunder.userId, '0.00', '0.00');
    expect(c).toMatchObject({ state: 'open', expected_amount: '-10.00', difference: '10.00', cash_refunded: '10.00' });
    // The counted period is never recalculated and the refund does not move into the next one.
    expect(await position(ctx.ownerToken, refunder.userId)).toMatchObject({ cash_refunded: '0.00', expected_amount: '0.00' });
  });

  it('applying patient credit changes the destination balance without moving cash custody (v1.65 rule 49)', async () => {
    const clerk = await cashier('accountant');
    await counted(ctx.ownerToken, clerk.userId, '0.00', '0.00');
    const target = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const created = await post(clerk.token, 'invoices', {
      patient_id: target.patient_id, items: [{ description: 'Separate treatment', unit_price: '100.00' }],
    });
    expect(created.status).toBe(201);
    const source = created.body.data.id as string;
    expect((await post(clerk.token, `invoices/${source}/issue`)).status).toBe(200);
    expect((await post(clerk.token, `invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
    expect((await post(clerk.token, `invoices/${source}/credit-notes`, {
      reason: 'Treatment returned', patient_amount: '30.00',
    })).status).toBe(201);
    const before = await position(ctx.ownerToken, clerk.userId);
    const applied = await post(clerk.token, `invoices/${source}/settlements`, {
      source: { kind: 'existing_credit', reason: 'Apply retained patient credit to treatment invoice' }, disposition: { kind: 'apply', invoice_id: target.id, amount: '25.00' },
    }).set('Idempotency-Key', 'cash-application-066');
    expect(applied.status).toBe(201);
    expect(await position(ctx.ownerToken, clerk.userId)).toEqual(before);
  });

  it('forces both receipt/count lock orders so cash belongs to exactly one count period', async () => {
    const receiptFirst = await cashier();
    await counted(ctx.accountant.token, receiptFirst.userId, '0.00', '0.00');
    const heldReceipt = await holdCustody(receiptFirst.userId);
    let paymentFirstResult!: Awaited<ReturnType<typeof post>>;
    let countAfterResult!: Awaited<ReturnType<typeof count>>;
    const receiptFirstPending: PromiseLike<unknown>[] = [];
    try {
      const paymentFirst = post(receiptFirst.token, `invoices/${invoiceId}/payments`, { amount: '7.00', payment_method: 'cash' }).then((response) => response);
      receiptFirstPending.push(paymentFirst);
      await waitForCustodyWaiters(1);
      const countAfter = count(ctx.accountant.token, receiptFirst.userId, '7.00', '0.00').then((response) => response);
      receiptFirstPending.push(countAfter);
      await waitForCustodyWaiters(2);
      heldReceipt.release();
      [paymentFirstResult, countAfterResult] = await Promise.all([paymentFirst, countAfter]);
    } finally { heldReceipt.release(); await heldReceipt.done; await Promise.allSettled(receiptFirstPending); }
    expect(paymentFirstResult.status).toBe(201);
    expect(countAfterResult.status).toBe(201);
    expect((countAfterResult.body.data as Count).cash_received).toBe('7.00');
    expect((await position(ctx.accountant.token, receiptFirst.userId)).cash_received).toBe('0.00');

    const countFirstCashier = await cashier();
    await counted(ctx.accountant.token, countFirstCashier.userId, '0.00', '0.00');
    const heldCount = await holdCustody(countFirstCashier.userId);
    let countBeforeResult!: Awaited<ReturnType<typeof count>>;
    let paymentAfterResult!: Awaited<ReturnType<typeof post>>;
    const countFirstPending: PromiseLike<unknown>[] = [];
    try {
      const countBefore = count(ctx.accountant.token, countFirstCashier.userId, '0.00', '0.00').then((response) => response);
      countFirstPending.push(countBefore);
      await waitForCustodyWaiters(1);
      const paymentAfter = post(countFirstCashier.token, `invoices/${invoiceId}/payments`, { amount: '9.00', payment_method: 'cash' }).then((response) => response);
      countFirstPending.push(paymentAfter);
      await waitForCustodyWaiters(2);
      heldCount.release();
      [countBeforeResult, paymentAfterResult] = await Promise.all([countBefore, paymentAfter]);
    } finally { heldCount.release(); await heldCount.done; await Promise.allSettled(countFirstPending); }
    expect(countBeforeResult.status).toBe(201);
    expect(paymentAfterResult.status).toBe(201);
    const before = countBeforeResult.body.data as Count;
    expect(before.cash_received).toBe('0.00');
    expect(Number(before.cash_received) + Number((await position(ctx.accountant.token, countFirstCashier.userId)).cash_received)).toBe(9);
  });

  it('forces count/void lock ordering so voiding never loses or double counts the receipt', async () => {
    const c = await cashier();
    const baseline = await counted(ctx.accountant.token, c.userId, '0.00', '0.00');
    const paid = await pay(c.token, '10.00');
    const receiptCount = await counted(ctx.accountant.token, c.userId, '10.00', '0.00');

    const countFirstLock = await holdCustody(c.userId);
    let nextCount!: Awaited<ReturnType<typeof count>>;
    let voided!: Awaited<ReturnType<typeof post>>;
    const countVoidPending: PromiseLike<unknown>[] = [];
    try {
      const nextCountRequest = count(ctx.accountant.token, c.userId, '10.00', '0.00').then((response) => response);
      countVoidPending.push(nextCountRequest);
      await waitForCustodyWaiters(1);
      const voidAfterRequest = post(ctx.ownerToken, `cash-counts/${receiptCount.id}/void`, { reason: 'Concurrent close correction' }).then((response) => response);
      countVoidPending.push(voidAfterRequest);
      await waitForCustodyWaiters(2);
      countFirstLock.release();
      [nextCount, voided] = await Promise.all([nextCountRequest, voidAfterRequest]);
    } finally { countFirstLock.release(); await countFirstLock.done; await Promise.allSettled(countVoidPending); }

    expect(nextCount.status).toBe(201);
    expect(voided.status).toBe(409);
    expect(await prisma.payment.count({ where: { id: paid.id } })).toBe(1);
    const countedPeriod = nextCount.body.data as Count;
    expect(Number(countedPeriod.opening_amount ?? 0) + Number(countedPeriod.cash_received ?? 0)).toBe(10);
    expect(countedPeriod.expected_amount).toBe('10.00');
    expect((await get(ctx.ownerToken, `cash-counts/${baseline.id}`)).body.data.state).toBe('baseline');
    expect((await get(ctx.ownerToken, `cash-counts/${receiptCount.id}`)).body.data.state).toBe('balanced');
    expect(countedPeriod.period_from).toBe(receiptCount.counted_at);

    const voidFirstCashier = await cashier();
    const voidFirstBaseline = await counted(ctx.accountant.token, voidFirstCashier.userId, '0.00', '0.00');
    const voidFirstPayment = await pay(voidFirstCashier.token, '11.00');
    const voidFirstCount = await counted(ctx.accountant.token, voidFirstCashier.userId, '11.00', '0.00');
    const voidFirstLock = await holdCustody(voidFirstCashier.userId);
    let voidFirstResult!: Awaited<ReturnType<typeof post>>;
    let recountResult!: Awaited<ReturnType<typeof count>>;
    const voidFirstPending: PromiseLike<unknown>[] = [];
    try {
      const voidRequest = post(ctx.ownerToken, `cash-counts/${voidFirstCount.id}/void`, { reason: 'Void before recount' }).then((response) => response);
      voidFirstPending.push(voidRequest);
      await waitForCustodyWaiters(1);
      const recountRequest = count(ctx.accountant.token, voidFirstCashier.userId, '11.00', '0.00').then((response) => response);
      voidFirstPending.push(recountRequest);
      await waitForCustodyWaiters(2);
      voidFirstLock.release();
      [voidFirstResult, recountResult] = await Promise.all([voidRequest, recountRequest]);
    } finally { voidFirstLock.release(); await voidFirstLock.done; await Promise.allSettled(voidFirstPending); }
    expect(voidFirstResult.status).toBe(200);
    expect(recountResult.status).toBe(201);
    expect(await prisma.payment.count({ where: { id: voidFirstPayment.id } })).toBe(1);
    const recount = recountResult.body.data as Count;
    expect(recount.period_from).toBe(voidFirstBaseline.counted_at);
    expect(recount.cash_received).toBe('11.00');
    expect(recount.expected_amount).toBe('11.00');
    expect((await get(ctx.ownerToken, `cash-counts/${voidFirstCount.id}`)).body.data.state).toBe('voided');
  });

  it('keeps a real handover in safe custody when its count is voided, and carries it into the next drawer count once', async () => {
    const c = await cashier();
    await counted(ctx.accountant.token, c.userId, '0.00', '0.00');
    const paid = await pay(c.token, '100.00');
    const handed = await counted(ctx.accountant.token, c.userId, '100.00', '80.00');
    expect(handed.custody_movements).toHaveLength(1);
    expect(handed.custody_movements[0]).toMatchObject({ kind: 'handover_to_safe', amount: '80.00' });
    expect((await prisma.cashCustodyMovement.aggregate({ where: { cashier_id: c.userId }, _sum: { amount: true } }))._sum.amount?.toString()).toBe('80');

    const voided = await post(ctx.ownerToken, `cash-counts/${handed.id}/void`, { reason: 'Count was recorded against the wrong till' });
    expect(voided.status).toBe(200);
    expect((await get(ctx.ownerToken, `cash-counts/${handed.id}`)).body.data).toMatchObject({ state: 'voided', handed_over_amount: '80.00' });
    expect(await position(ctx.ownerToken, c.userId)).toMatchObject({ cash_received: '100.00', cash_custody_outflow: '80.00', expected_amount: '20.00' });

    const recount = await counted(ctx.accountant.token, c.userId, '20.00', '0.00');
    expect(recount).toMatchObject({ state: 'balanced', expected_amount: '20.00', cash_received: '100.00', handed_over_amount: '0.00' });
    expect(recount.period_from).not.toBeNull();
    expect(await prisma.payment.count({ where: { id: paid.id } })).toBe(1);
    expect((await prisma.cashCustodyMovement.aggregate({ where: { cashier_id: c.userId }, _sum: { amount: true } }))._sum.amount?.toString()).toBe('80');
  });

  it('corrects a handover only with an independently approved, exact, idempotent inverse movement', async () => {
    const c = await cashier();
    const handed = await counted(ctx.accountant.token, c.userId, '100.00', '75.00');
    const movementId = handed.custody_movements[0].id;
    const route = `cash-counts/handovers/${movementId}/corrections`;
    const body = { reason: 'The safe receipt was entered against this count in error' };
    const correction = await post(ctx.ownerToken, route, body).set('Idempotency-Key', 'custody-correction-001');
    expect(correction.status).toBe(201);
    expect(correction.body.data).toMatchObject({ kind: 'correction', reverses_id: movementId, amount: '75.00', replayed: false });
    const replay = await post(ctx.ownerToken, route, body).set('Idempotency-Key', 'custody-correction-001');
    expect(replay.status).toBe(201);
    expect(replay.body.data).toMatchObject({ id: correction.body.data.id, replayed: true });
    expect((await post(ctx.ownerToken, route, body).set('Idempotency-Key', 'custody-correction-002')).status).toBe(409);
    expect(await position(ctx.ownerToken, c.userId)).toMatchObject({ cash_custody_outflow: '-75.00', expected_amount: '100.00' });
    const original = await prisma.cashCustodyMovement.findUniqueOrThrow({ where: { id: movementId } });
    expect(original.kind).toBe('handover_to_safe');
    expect(original.amount.toString()).toBe('75');
    expect(original.reason).toBe(`Count handover ${handed.id}`);
    expect((await get(ctx.ownerToken, `cash-counts/${handed.id}`)).body.data.handed_over_amount).toBe('75.00');
  });

  it('a difference is open until a reviewer, who is never the cashier or the counter, decides - the Owner excepted; the review creates no money', async () => {
    const paymentsBefore = await prisma.payment.count();
    await pay(admin.token, '25.00');
    await counted(ctx.accountant.token, admin.userId, '0.00', '0.00'); // baseline (after the 25.00 above)
    await pay(admin.token, '20.00');
    const shortage = await counted(ctx.accountant.token, admin.userId, '15.00', '15.00'); // expected 20.00
    expect(shortage).toMatchObject({ state: 'open', difference: '-5.00' });
    // The cashier himself (an Admin holds Review) is refused on his own shortage.
    const own = await post(admin.token, `cash-counts/${shortage.id}/review`, { resolution: 'explained', note: 'It was a mistake' });
    expect(own.status).toBe(403);
    // A note is mandatory (3-300).
    const other = await cashier('admin');
    expect((await post(other.token, `cash-counts/${shortage.id}/review`, { resolution: 'accepted', note: 'x' })).status).toBe(422);
    expect((await post(other.token, `cash-counts/${shortage.id}/review`, { resolution: 'bogus', note: 'Fine' })).status).toBe(422);
    const ok = await post(other.token, `cash-counts/${shortage.id}/review`, { resolution: 'explained', note: 'Found: a mistaken entry' });
    expect(ok.status).toBe(200);
    expect((ok.body.data as Count).state).toBe('reviewed');
    expect((ok.body.data as Count).resolution).toMatchObject({ resolution: 'explained', note: 'Found: a mistaken entry' });
    expect((await post(other.token, `cash-counts/${shortage.id}/review`, { resolution: 'accepted', note: 'Again' })).status).toBe(409);
    expect(await prisma.payment.count()).toBe(paymentsBefore + 2); // only the two payments of this test
  });

  it('the Owner may review any count, including one they counted themselves', async () => {
    const c = await cashier();
    await counted(ctx.ownerToken, c.userId, '0.00', '0.00');
    await pay(c.token, '10.00');
    const shortage = await counted(ctx.ownerToken, c.userId, '4.00', '4.00');
    expect(shortage.difference).toBe('-6.00');
    const res = await post(ctx.ownerToken, `cash-counts/${shortage.id}/review`, { resolution: 'accepted', note: 'The clinic accepts it' });
    expect(res.status).toBe(200);
    expect((res.body.data as Count).state).toBe('reviewed');
  });

  it('only the latest live count can be voided, by the Owner, with a reason; a voided count stays visible and cannot be reviewed or voided again; the period reopens', async () => {
    const c = await cashier();
    const baseline = await counted(ctx.accountant.token, c.userId, '10.00', '0.00');
    await pay(c.token, '30.00');
    const second = await counted(ctx.accountant.token, c.userId, '30.00', '0.00'); // expected 40.00, shortage -10.00
    expect((await post(ctx.accountant.token, `cash-counts/${second.id}/void`, { reason: 'Miscounted' })).status).toBe(403); // Owner only
    expect((await post(ctx.ownerToken, `cash-counts/${baseline.id}/void`, { reason: 'Too old' })).status).toBe(409); // not the latest
    expect((await post(ctx.ownerToken, `cash-counts/${second.id}/void`, { reason: 'x' })).status).toBe(422);
    const voided = await post(ctx.ownerToken, `cash-counts/${second.id}/void`, { reason: 'Miscounted the notes' });
    expect(voided.status).toBe(200);
    expect(voided.body.data).toMatchObject({ state: 'voided', voided: { reason: 'Miscounted the notes' } });
    expect((await post(ctx.ownerToken, `cash-counts/${second.id}/void`, { reason: 'Again please' })).status).toBe(409);
    expect((await post(ctx.ownerToken, `cash-counts/${second.id}/review`, { resolution: 'accepted', note: 'Too late' })).status).toBe(409);
    expect((await get(ctx.ownerToken, `cash-counts/${second.id}`)).body.data.state).toBe('voided');
    // The count before it is the boundary again: the next count covers both periods.
    const again = await counted(ctx.accountant.token, c.userId, '40.00', '0.00');
    expect(again).toMatchObject({ state: 'balanced', opening_amount: '10.00', cash_received: '30.00', expected_amount: '40.00', period_from: baseline.counted_at });
  });

  it('voiding the baseline makes the next count a baseline again', async () => {
    const c = await cashier();
    const baseline = await counted(ctx.accountant.token, c.userId, '5.00', '0.00');
    expect((await post(ctx.ownerToken, `cash-counts/${baseline.id}/void`, { reason: 'Counted the wrong drawer' })).status).toBe(200);
    expect(await position(ctx.accountant.token, c.userId)).toMatchObject({ baseline: true, expected_amount: null });
    expect(await counted(ctx.accountant.token, c.userId, '8.00', '0.00')).toMatchObject({ state: 'baseline' });
  });

  it('a reader limited to their own sees their own counts and results; another person’s position is 403 and another’s count 404; recording is refused', async () => {
    const mine = await cashier();
    const theirs = await cashier();
    await counted(ctx.accountant.token, mine.userId, '10.00', '0.00');
    const mineLater = await counted(ctx.accountant.token, mine.userId, '5.00', '0.00'); // expected 10.00 -> shortage shown to its cashier
    const hers = await counted(ctx.accountant.token, theirs.userId, '9.00', '0.00');
    const list = await get(mine.token, 'cash-counts');
    expect(list.status).toBe(200);
    expect(list.body.data.items.every((i: Count) => i.cashier.id === mine.userId)).toBe(true);
    expect(list.body.data.items.map((i: Count) => i.id)).toContain(mineLater.id);
    expect((await get(mine.token, `cash-counts/${mineLater.id}`)).body.data).toMatchObject({ state: 'open', difference: '-5.00' });
    expect((await get(mine.token, `cash-counts/${hers.id}`)).status).toBe(404);
    expect((await get(mine.token, `cash-counts?cashier_id=${theirs.userId}`)).body.data.items).toEqual([]);
    expect((await get(mine.token, `billing/cash-position?cashier_id=${theirs.userId}&branch_id=${ctx.branchId}`)).status).toBe(403);
    expect((await get(mine.token, `billing/cash-position?branch_id=${ctx.branchId}`)).status).toBe(200);
    expect((await count(mine.token, mine.userId, '1.00', '0.00')).status).toBe(403);
    expect((await post(mine.token, `cash-counts/${mineLater.id}/review`, { resolution: 'accepted', note: 'Mine' })).status).toBe(403);
  });
});
