import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { expectNoAudit, startAudit } from '../setup/audit';
import { addDays } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface Row {
  id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  amount: string;
  payment_method: string;
  recorded_time: string;
  payment_date: string;
  /** v1.53: the local day it was recorded. */
  recorded_date: string;
  back_dated: boolean;
  invoice: { id: string; invoice_number: string | null };
  patient: { id: string; patient_number: string };
  refund_of: { id: string; payment_number: string } | null;
}
interface Collections {
  date: string;
  from: string;
  to: string;
  by_day: { date: string; received: string; refunded: string; net: string; cash_to_hand_over: string; count: number }[];
  branch: { id: string; name: string | null };
  cashier: { id: string; name: string; employee_number: string | null };
  currency: string;
  by_method: { method: string; received: string; refunded: string; net: string; count: number }[];
  cash_to_hand_over: string;
  total_received: string;
  total_refunded: string;
  net: string;
  payment_count: number;
  refund_count: number;
  invoice_count: number;
  payments: Row[];
  refunds: Row[];
  generated_at: string;
}

/**
 * 050 (MVP v1.48 §12 rule 37, §21 Billing 17–23): *My collections* — the payment and refund rows one person recorded on one local
 * day of the organisation, keyed on the instant they were recorded (never the back-datable payment date), on invoices of the
 * active branch; by method with cash to hand over; Payments Read (a) reads only one's own, a full grant anyone's.
 */
describe('billing: own collections', () => {
  let ctx: CycleContext;
  let colleague: { userId: string; token: string };
  let assistant: { token: string };
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    request(app).post(`/api/v1/${url}`).set(bearer(token)).set(headers).send(body);
  const get = (token: string, url: string, headers: Record<string, string> = {}) => request(app).get(`/api/v1/${url}`).set(bearer(token)).set(headers);
  const collections = async (token: string, query = '', headers: Record<string, string> = {}) => {
    const res = await get(token, `billing/collections${query}`, headers);
    expect(res.status).toBe(200);
    return res.body.data as Collections;
  };

  /**
   * An issued invoice for one line (+ the organisation's 15 % VAT), prepared and issued by the accountant. A manual invoice is
   * filed in its patient's branch (047), so the patient is registered in `branchId`.
   */
  const issued = async (price = 100, headers: Record<string, string> = {}, branchId = ctx.branchId) => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: branchId, patient_number: `P-COL-${seq}`, first_name: 'Col', last_name: `Lect${seq}`, phone: `+9665000071${String(seq).padStart(2, '0')}` },
    });
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: price }] }, headers);
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`, {}, headers)).status).toBe(200);
    return draft.body.data.id as string;
  };
  const pay = async (token: string, invoiceId: string, amount: string, payment_method = 'cash', extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    const res = await post(token, `invoices/${invoiceId}/payments`, { amount, payment_method, ...extra }, headers);
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  /** Moves a row's recorded instant (what a payment made at that moment would carry). */
  const recordedAt = (id: string, iso: string) => prisma.payment.update({ where: { id }, data: { created_at: new Date(iso) } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    colleague = await createUserWithRoles(app, ctx, ['receptionist']);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    await prisma.user.update({ where: { id: ctx.receptionist.id }, data: { employee_number: 'R-07' } });
  });
  afterAll(disconnectDb);

  it('adds up what she recorded today by method — cash to hand over, the invoices — and leaves out what others recorded', async () => {
    const a = await issued(100);
    const b = await issued(100);
    const c = await issued(100);
    const first = await pay(ctx.receptionist.token, a, '30.00');
    await pay(ctx.receptionist.token, b, '20.00', 'card', { reference_number: 'AUTH-9' });
    await pay(ctx.receptionist.token, a, '10.00');
    await pay(colleague.token, b, '15.00');
    await pay(ctx.accountant.token, c, '40.00');
    // A refund of her payment by the accountant counts in the accountant's collections (the cash left that drawer), not hers.
    const refund = await post(ctx.accountant.token, `payments/${first}/refund`, { amount: '5.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
    expect(refund.status).toBe(201);

    const mine = await collections(ctx.receptionist.token);
    expect(mine).toMatchObject({ date: today(), branch: { id: ctx.branchId }, cashier: { id: ctx.receptionist.id, employee_number: 'R-07' } });
    expect(mine.currency).toBeTruthy();
    expect(mine.by_method).toEqual([
      { method: 'card', received: '20.00', refunded: '0.00', net: '20.00', count: 1 },
      { method: 'cash', received: '40.00', refunded: '0.00', net: '40.00', count: 2 },
    ]);
    expect(mine).toMatchObject({ cash_to_hand_over: '40.00', total_received: '60.00', total_refunded: '0.00', net: '60.00', payment_count: 3, refund_count: 0, invoice_count: 2 });
    expect(mine.payments.map((p) => p.amount)).toEqual(['30.00', '20.00', '10.00']);
    expect(mine.payments.every((p) => p.back_dated === false && p.payment_date === today() && /^\d{2}:\d{2}$/.test(p.recorded_time))).toBe(true);
    expect(mine.payments[0]).toMatchObject({ id: first, kind: 'payment', invoice: { id: a }, refund_of: null });
    expect(mine.refunds).toEqual([]);
    expect(Date.parse(mine.generated_at)).not.toBeNaN();

    const accounts = await collections(ctx.accountant.token);
    expect(accounts.cashier.id).toBe(ctx.accountant.id);
    expect(accounts.payments.map((p) => p.amount)).toEqual(['40.00']);
    expect(accounts.refunds).toHaveLength(1);
    expect(accounts.refunds[0]).toMatchObject({ kind: 'refund', amount: '5.00', payment_method: 'cash', refund_of: { id: first } });
    expect(accounts).toMatchObject({ cash_to_hand_over: '35.00', total_received: '40.00', total_refunded: '5.00', net: '35.00', invoice_count: 1, refund_count: 1 });
  });

  // Clinic feedback 2026-10-30 (MVP v1.53 §12 rule 37): the desk views and prints its collections from one day to another.
  it('adds up a period from–to by the recorded day, with a line per day; one day answers as before', async () => {
    const d1 = dayFromToday(-20);
    const d2 = addDays(d1, 2);
    const inv = await issued(300);
    const p1 = await pay(colleague.token, inv, '11.00');
    const p2 = await pay(colleague.token, inv, '12.00', 'card');
    const p3 = await pay(colleague.token, inv, '13.00');
    const after = await pay(colleague.token, inv, '14.00');
    // Asia/Riyadh is UTC+3: 08:00 UTC is 11:00 on the same local day.
    await recordedAt(p1, `${d1}T08:00:00.000Z`);
    await recordedAt(p2, `${d2}T08:00:00.000Z`);
    await recordedAt(p3, `${d2}T09:00:00.000Z`);
    await recordedAt(after, `${addDays(d2, 1)}T08:00:00.000Z`);

    const period = await collections(colleague.token, `?from=${d1}&to=${d2}`);
    expect(period).toMatchObject({ from: d1, to: d2, total_received: '36.00', cash_to_hand_over: '24.00', payment_count: 3, invoice_count: 1 });
    expect(period.payments.map((p) => [p.amount, p.recorded_date])).toEqual([['11.00', d1], ['12.00', d2], ['13.00', d2]]);
    expect(period.by_day).toEqual([
      { date: d1, received: '11.00', refunded: '0.00', net: '11.00', cash_to_hand_over: '11.00', count: 1 },
      { date: d2, received: '25.00', refunded: '0.00', net: '25.00', cash_to_hand_over: '13.00', count: 2 },
    ]);
    const oneDay = await collections(colleague.token, `?date=${d2}`);
    expect(oneDay).toMatchObject({ date: d2, from: d2, to: d2, total_received: '25.00', payment_count: 2 });
    expect(oneDay.by_day).toHaveLength(1);
  });

  it('refuses a period that ends before it starts, is longer than 31 days, or comes with a single date (422)', async () => {
    const d = dayFromToday(-60);
    for (const [query, field] of [
      [`?from=${d}&to=${addDays(d, -1)}`, 'to'],
      [`?from=${d}&to=${addDays(d, 31)}`, 'to'],
      [`?date=${d}&from=${d}`, 'date'],
    ] as const) {
      const res = await get(ctx.receptionist.token, `billing/collections${query}`);
      expect(res.status).toBe(422);
      expect((res.body.error as { field: string }[]).map((e) => e.field)).toContain(field);
    }
    expect((await get(ctx.receptionist.token, `billing/collections?from=${d}&to=${addDays(d, 30)}`)).status).toBe(200);
  });

  it('keys on the recorded instant in the clinic\'s time zone: 23:59 and 00:01 fall on their own local day; a back-dated payment date counts on the day it was recorded', async () => {
    // Asia/Riyadh is UTC+3: the local day D starts at 21:00 UTC on the day before.
    const day = dayFromToday(-10);
    const before = addDays(day, -1);
    const inv = await issued(200);
    const lateBefore = await pay(colleague.token, inv, '1.00');
    const earlyOn = await pay(colleague.token, inv, '2.00', 'cash', { payment_date: addDays(day, -5), date_reason: 'Entered after the audit' }); // older than a week back (C5-19)
    const lateOn = await pay(colleague.token, inv, '3.00');
    const earlyAfter = await pay(colleague.token, inv, '4.00');
    await recordedAt(lateBefore, `${before}T20:59:00.000Z`);
    await recordedAt(earlyOn, `${before}T21:01:00.000Z`);
    await recordedAt(lateOn, `${day}T20:59:00.000Z`);
    await recordedAt(earlyAfter, `${day}T21:01:00.000Z`);

    const onDay = await collections(colleague.token, `?date=${day}`);
    expect(onDay.date).toBe(day);
    expect(onDay.payments.map((p) => p.id)).toEqual([earlyOn, lateOn]);
    expect(onDay.payments[0]).toMatchObject({ recorded_time: '00:01', payment_date: addDays(day, -5), back_dated: true });
    expect(onDay.payments[1]).toMatchObject({ recorded_time: '23:59', back_dated: true });
    expect(onDay.total_received).toBe('5.00');
    expect((await collections(colleague.token, `?date=${before}`)).payments.map((p) => p.id)).toEqual([lateBefore]);
    expect((await collections(colleague.token, `?date=${addDays(day, 1)}`)).payments.map((p) => p.id)).toEqual([earlyAfter]);

    // The cash summary still places a row on its payment date (§12 rule 25 unchanged).
    const summary = await get(ctx.accountant.token, `billing/cash-summary?date=${addDays(day, -5)}`);
    expect(summary.body.data.payments.map((p: { id: string }) => p.id)).toEqual([earlyOn]);
  });

  it('a day with nothing recorded answers zero totals (a nil hand-over)', async () => {
    const empty = await collections(colleague.token, `?date=${dayFromToday(-400)}`);
    expect(empty).toMatchObject({ by_method: [], payments: [], refunds: [], cash_to_hand_over: '0.00', total_received: '0.00', total_refunded: '0.00', net: '0.00', invoice_count: 0 });
  });

  it('Payments Read (a) reads only her own (another person → 403); a full grant names any member (unknown → 404)', async () => {
    const refused = await get(ctx.receptionist.token, `billing/collections?received_by=${colleague.userId}`);
    expect(refused.status).toBe(403);
    expect(refused.body.data).toBeUndefined();
    expect((await collections(ctx.receptionist.token, `?received_by=${ctx.receptionist.id}`)).cashier.id).toBe(ctx.receptionist.id);

    const hers = await collections(ctx.accountant.token, `?received_by=${ctx.receptionist.id}&date=${today()}&branch_id=${ctx.branchId}`);
    expect(hers.cashier.id).toBe(ctx.receptionist.id);
    expect(hers.total_received).toBe('60.00');
    expect((await collections(ctx.ownerToken, `?received_by=${colleague.userId}`)).cashier.id).toBe(colleague.userId);
    expect((await get(ctx.accountant.token, 'billing/collections?received_by=00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('validates its query; doctor reads own collections and assistant lacks Payments Read', async () => {
    expect((await get(ctx.accountant.token, 'billing/collections?date=nope')).status).toBe(422);
    expect((await get(ctx.accountant.token, 'billing/collections?received_by=nope')).status).toBe(422);
    expect((await get(ctx.accountant.token, 'billing/collections?branch_id=00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await collections(ctx.doctor.token)).cashier.id).toBe(ctx.doctor.id);
    expect((await get(ctx.doctor.token, `billing/collections?received_by=${colleague.userId}`)).status).toBe(403);
    expect((await get(assistant.token, 'billing/collections')).status).toBe(403);
    expect((await request(app).get('/api/v1/billing/collections')).status).toBe(401);
  });

  it('a payment taken at check-in (Check in and pay, 037/039) shows in her collections', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 150, checkin_payment_rule: 'any_amount' } });
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-COL-CHK', first_name: 'Check', last_name: 'In', phone: '+966500007199' } });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled', startTime: '10:30' });
    expect((await post(colleague.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    const invoice = await post(colleague.token, `appointments/${apt.id}/invoice`);
    const invoiceId = invoice.body.data.invoice.id as string;
    expect((await post(colleague.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    const paid = await pay(colleague.token, invoiceId, '100.00');
    const today_ = await collections(colleague.token);
    expect(today_.payments.map((p) => p.id)).toContain(paid);
    expect(today_.payments.find((p) => p.id === paid)).toMatchObject({ invoice: { id: invoiceId }, patient: { id: patient.id } });
  });

  it('is per branch (047): the active branch by default, another of hers after switching, a branch outside her set → 404', async () => {
    const north = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH-COL' } })).id;
    const switchTo = { 'X-Branch-Id': north };
    expect((await request(app).put(`/api/v1/users/${colleague.userId}`).set(bearer(ctx.ownerToken)).send({ branch_ids: [ctx.branchId, north] })).status).toBe(200);
    const northInvoice = await issued(100, switchTo, north);
    const mainInvoice = await issued(100);
    const northPaid = await pay(colleague.token, northInvoice, '7.00', 'cash', {}, switchTo);
    const mainPaid = await pay(colleague.token, mainInvoice, '8.00');

    const main = await collections(colleague.token);
    expect(main.branch.id).toBe(ctx.branchId);
    expect(main.payments.map((p) => p.id)).toContain(mainPaid);
    expect(main.payments.map((p) => p.id)).not.toContain(northPaid);
    const switched = await collections(colleague.token, '', switchTo);
    expect(switched.branch).toMatchObject({ id: north, name: 'North' });
    expect(switched.payments.map((p) => p.id)).toEqual([northPaid]);
    expect((await collections(colleague.token, `?branch_id=${north}`)).payments.map((p) => p.id)).toEqual([northPaid]);

    expect((await request(app).put(`/api/v1/users/${colleague.userId}`).set(bearer(ctx.ownerToken)).send({ branch_ids: [ctx.branchId] })).status).toBe(200);
    expect((await get(colleague.token, `billing/collections?branch_id=${north}`)).status).toBe(404);
  });

  it('is a read about no patient: no audit entry and no report event (FR-009)', async () => {
    const start = new Date();
    await collections(ctx.receptionist.token);
    await collections(ctx.accountant.token, `?received_by=${ctx.receptionist.id}`);
    expect(await expectNoAudit({ organization_id: ctx.organizationId, action: { in: ['read', 'export', 'print'] }, created_at: { gte: start } })).toBe(0);
  });
});
