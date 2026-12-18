import request from 'supertest';
import type { $Enums } from '@prisma/client';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { billingWrites, fixClock, http, localInstant, newPatient, realClock } from './fixtures';

interface Dashboard {
  date: string;
  branch_id: string;
  generated_at: string;
  scope: string;
  currency: string;
  appointments: {
    total: number;
    upcoming_next_hour: number | null;
    awaiting_payment: number;
    waiting: number;
    in_chair: number;
    completed: number;
    cancelled: number;
    no_show: number;
    rescheduled: number;
    new_consultations: number;
    follow_ups: number;
  } | null;
  patients: { new_today: number } | null;
  money: {
    revenue_today: { total: string; patients: string; insurers: string | null };
    outstanding: string;
    overdue: string;
    insurers_owe: string | null;
    month_to_date: { from: string; to: string; net_billed: string; collected: string; collection_ratio: number | null };
  };
}

interface Card {
  appointment: { id: string; status: string };
}

/**
 * 025 US1 (FR-001, FR-002, FR-032; MVP v1.20 §15 *Reporting Amendment* rule 1, §21 Reporting #1; SC-003, SC-005): the
 * owner's day at a glance — appointments of the branch and day counted from the same rows as the waiting list (reschedule
 * moves apart, *upcoming* from the reports' clock), registrations by local day, today's collected money with its insurer
 * part, outstanding patient balances (credits due never netted), insurers owe, month-to-date; cached per branch, day and
 * scope for 5 minutes and cleared by every write to the branch's appointments, patients, invoices and payments.
 */
describe('GET /reports/dashboard', () => {
  let ctx: CycleContext;
  let day: string;
  let yesterday: string;
  let northId: string;
  let companyId: string;
  let assistantToken: string;
  const ids = {} as Record<string, string>;

  const api = http(app);
  const dash = (token: string, query = '') => request(app).get(`/api/v1/reports/dashboard${query}`).set(bearer(token));
  const read = async (token: string, query = '') => {
    const res = await dash(token, query);
    expect(res.status).toBe(200);
    return res.body.data as Dashboard;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    day = today();
    yesterday = dayFromToday(-1);
    // The reports' clock: 10:00 of the organisation's today (the *next hour* is 10:00–11:00).
    fixClock(day, '10:00');
    // Round amounts: no VAT in this suite.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 0 } });
    // The fixture's two patients registered long ago.
    await prisma.patient.updateMany({ where: { branch_id: ctx.branchId }, data: { registration_date: localInstant(dayFromToday(-40), '09:00') } });
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Dashboard Insurer' } })).id;

    const patient = async () => (await newPatient({ branchId: ctx.branchId })).id;
    const at = async (status: $Enums.AppointmentStatus, startTime: string, providerId = ctx.doctor.id) =>
      (await createAppointment(ctx, { status, startTime, patientId: await patient(), providerId })).id;

    // Scenario 1: 12 appointments of the branch today.
    ids.cancelled = await at('cancelled', '08:00');
    ids.move = await at('cancelled', '08:30');
    ids.noShow = await at('no_show', '09:00', ctx.otherDoctor.id);
    ids.done1 = await at('completed', '08:00', ctx.otherDoctor.id);
    ids.done2 = await at('completed', '08:15');
    ids.done3 = await at('completed', '08:45');
    ids.waiting1 = await at('checked_in', '09:30');
    ids.waiting2 = await at('checked_in', '09:40', ctx.otherDoctor.id);
    ids.chair = await at('in_progress', '09:20');
    ids.next1 = await at('scheduled', '10:00');
    ids.next2 = await at('confirmed', '10:45', ctx.otherDoctor.id);
    ids.later = await at('scheduled', '11:00');
    // The reschedule: the moved appointment is named by its replacement two days later.
    const replacement = await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(2), startTime: '09:00', patientId: await patient() });
    await prisma.appointment.update({ where: { id: replacement.id }, data: { rescheduled_from: ids.move } });
    // Not this branch's day: another branch.
    const northPatient = await newPatient({ branchId: northId });
    await createAppointment(ctx, { status: 'scheduled', startTime: '10:30', branchId: northId, patientId: northPatient.id });

    // Scenario 2: two registrations today at the branch (one at 00:30 local — still yesterday in UTC), one yesterday,
    // one today at another branch.
    await newPatient({ branchId: ctx.branchId, registered: localInstant(day, '00:30') });
    await newPatient({ branchId: ctx.branchId, registered: localInstant(day, '09:00') });
    await newPatient({ branchId: ctx.branchId, registered: localInstant(yesterday, '23:30') });
    await newPatient({ branchId: northId, registered: localInstant(day, '08:00') });

    // Scenarios 3 and 4: the day's money.
    const billing = billingWrites(app, ctx.ownerToken);
    ids.invoiceA = await billing.issued(await patient(), [{ description: 'Crown', unit_price: 900 }]);
    ids.cashPayment = await billing.pay(ids.invoiceA, '500.00', 'cash');
    await billing.pay(ids.invoiceA, '300.00', 'card');
    await billing.refund(ids.cashPayment, '100.00');
    // B owes 450, due ten days ago (overdue).
    ids.invoiceB = await billing.issued(await patient(), [{ description: 'Bridge', unit_price: 450 }]);
    await prisma.invoice.update({ where: { id: ids.invoiceB }, data: { due_date: parseDate(dayFromToday(-10)) } });
    // C is paid in full yesterday; D is paid yesterday and credited 50 today (a credit due of 50, never netted).
    ids.invoiceC = await billing.issued(await patient(), [{ description: 'Filling', unit_price: 100 }]);
    await billing.pay(ids.invoiceC, '100.00', 'cash', yesterday);
    ids.invoiceD = await billing.issued(await patient(), [{ description: 'Filling', unit_price: 100 }]);
    await billing.pay(ids.invoiceD, '100.00', 'cash', yesterday);
    await billing.credit(ids.invoiceD, { patient_amount: '50.00' });
    // E is insured (20 % co-payment): the patient paid their 20 yesterday, the insurer owes 80.
    const insured = await patient();
    await billing.coverage(insured, { file_type: 'insurance', insurance_company_id: companyId, copay_pct: 20 });
    ids.invoiceE = await billing.issued(insured, [{ description: 'Root canal', unit_price: 100 }]);
    await billing.pay(ids.invoiceE, '20.00', 'cash', yesterday);
    // The insurer pays 1 000 today, 30 of it allocated to E (counted whole — §21 Reporting #6).
    await billing.insurerPay(companyId, '1000.00', day, [{ invoice_id: ids.invoiceE, amount: '30.00' }]);
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('counts the branch\'s day: 11 appointments, 2 in the next hour, the board\'s groups, reschedule moves apart (scenario 1)', async () => {
    const data = await read(ctx.ownerToken);
    expect(data).toMatchObject({ date: day, branch_id: ctx.branchId, scope: 'all', currency: 'SAR' });
    expect(data.generated_at).toEqual(expect.any(String));
    expect(data.appointments).toMatchObject({
      total: 11, upcoming_next_hour: 2, waiting: 2, in_chair: 1, completed: 3, cancelled: 1, no_show: 1, rescheduled: 1,
    });
  });

  it('agrees with the waiting list and its statistics for the same branch and day (FR-002, SC-003)', async () => {
    const data = await read(ctx.ownerToken);
    const stats = (await api.get(ctx.ownerToken, 'appointments/today/stats')).body.data as Record<string, number>;
    const cards = (await api.get(ctx.ownerToken, 'appointments/today')).body.data.cards as Card[];
    const group = (...statuses: string[]) => cards.filter((c) => statuses.includes(c.appointment.status)).length;
    const a = data.appointments!;
    expect(a.awaiting_payment).toBe(stats.awaiting_payment);
    expect(a.waiting).toBe(stats.waiting);
    expect(a.in_chair).toBe(stats.in_chair);
    expect(a.completed).toBe(stats.done);
    expect(a.no_show).toBe(stats.no_show);
    expect(a.new_consultations).toBe(stats.new_consultations);
    expect(a.follow_ups).toBe(stats.follow_ups);
    expect(a.total).toBe(stats.booked + a.cancelled);
    expect([a.waiting, a.in_chair, a.completed]).toEqual([group('checked_in'), group('in_progress'), group('completed')]);
    // The board's *No-show / Cancelled* group = no-shows + cancelled + rescheduled.
    expect(a.no_show + a.cancelled + a.rescheduled).toBe(group('no_show', 'cancelled'));
  });

  it('counts the registrations of the branch on the local day (scenario 2)', async () => {
    expect((await read(ctx.ownerToken)).patients).toEqual({ new_today: 2 });
  });

  it('answers today\'s collected money with its insurer part, equal to the cash summary\'s net (scenario 3)', async () => {
    const data = await read(ctx.ownerToken);
    expect(data.money.revenue_today).toEqual({ total: '1700.00', patients: '700.00', insurers: '1000.00' });
    const cash = await api.get(ctx.ownerToken, `billing/cash-summary?date=${day}&branch_id=${ctx.branchId}`);
    expect(cash.status).toBe(200);
    expect(cash.body.data.net).toBe(data.money.revenue_today.patients);
  });

  it('sums the positive patient balances, never netting a credit due; the overdue part; insurers owe (scenario 4)', async () => {
    const money = (await read(ctx.ownerToken)).money;
    expect(money.outstanding).toBe('650.00');
    expect(money.overdue).toBe('450.00');
    expect(money.insurers_owe).toBe('50.00');
  });

  it('answers month-to-date net billed, collected and the collection ratio', async () => {
    const mtd = (await read(ctx.ownerToken)).money.month_to_date;
    expect(mtd).toMatchObject({ from: `${day.slice(0, 7)}-01`, to: day, net_billed: '1600.00' });
    // Yesterday's 220 of patient payments are in this month unless today is the 1st.
    const collected = 1700 + (yesterday.slice(0, 7) === day.slice(0, 7) ? 220 : 0);
    expect(mtd.collected).toBe(collected.toFixed(2));
    expect(mtd.collection_ratio).toBe(Math.round((collected * 10_000) / 1600) / 10_000);
  });

  it('answers another day without the next hour, and an empty or holiday day with zeros (§21 Reporting #1)', async () => {
    const tomorrow = await read(ctx.ownerToken, `?date=${dayFromToday(1)}`);
    expect(tomorrow.date).toBe(dayFromToday(1));
    expect(tomorrow.appointments).toEqual({
      total: 0, upcoming_next_hour: null, awaiting_payment: 0, waiting: 0, in_chair: 0, completed: 0, cancelled: 0, no_show: 0, rescheduled: 0, new_consultations: 0, follow_ups: 0,
    });
    expect(tomorrow.patients).toEqual({ new_today: 0 });
    expect(tomorrow.money.revenue_today).toEqual({ total: '0.00', patients: '0.00', insurers: '0.00' });

    // The replacement of the reschedule counts on its own day in its own status.
    expect((await read(ctx.ownerToken, `?date=${dayFromToday(2)}`)).appointments).toMatchObject({ total: 1, rescheduled: 0, upcoming_next_hour: null });

    const holiday = dayFromToday(5);
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'National Day', date: parseDate(holiday) } });
    const closed = await read(ctx.ownerToken, `?date=${holiday}`);
    expect(closed.appointments).toMatchObject({ total: 0, waiting: 0, completed: 0, cancelled: 0, no_show: 0, rescheduled: 0 });
    expect(closed.money.month_to_date.from).toBe(`${holiday.slice(0, 7)}-01`);
  });

  it('reads another branch of the organisation; refuses a foreign branch (404) and bad input (422)', async () => {
    const north = await read(ctx.ownerToken, `?branch_id=${northId}`);
    expect(north.branch_id).toBe(northId);
    expect(north.appointments).toMatchObject({ total: 1, upcoming_next_hour: 1 });
    expect(north.patients).toEqual({ new_today: 1 });
    expect(north.money.revenue_today).toEqual({ total: '0.00', patients: '0.00', insurers: '0.00' });
    expect(north.money.outstanding).toBe('0.00');

    const foreign = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Elsewhere', email: 'else@test.clinic', phone: '+966500000777' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreign.id, name: 'Far', code: 'FAR' } });
    expect((await dash(ctx.ownerToken, `?branch_id=${foreignBranch.id}`)).status).toBe(404);
    expect((await dash(ctx.ownerToken, '?branch_id=nope')).status).toBe(422);
    expect((await dash(ctx.ownerToken, '?date=2026-02-30')).status).toBe(422);
  });

  it('gives the accountant the money only, the doctor their own day; refuses the roles without Reports Read', async () => {
    const finance = await read(ctx.accountant.token);
    expect(finance.scope).toBe('financial');
    expect(finance.appointments).toBeNull();
    expect(finance.patients).toBeNull();
    expect(finance.money.revenue_today.total).toBe('1700.00');

    const own = await read(ctx.doctor.token);
    expect(own.scope).toBe('summary');
    // The doctor's own appointments: cancelled, move, done2, done3, waiting1, chair, next1, later.
    expect(own.appointments).toMatchObject({ total: 7, upcoming_next_hour: 1, waiting: 1, in_chair: 1, completed: 2, cancelled: 1, no_show: 0, rescheduled: 1 });
    expect(own.money.revenue_today.insurers).toBeNull();
    expect(own.money.insurers_owe).toBeNull();
    // No invoice of the day is attributed to the doctor (manual invoices).
    expect(own.money.revenue_today).toEqual({ total: '0.00', patients: '0.00', insurers: null });
    expect(own.money.outstanding).toBe('0.00');

    expect((await dash(ctx.receptionist.token)).status).toBe(403);
    expect((await dash(assistantToken)).status).toBe(403);
    expect((await request(app).get('/api/v1/reports/dashboard')).status).toBe(401);
  });

  describe('freshness (FR-032, SC-005)', () => {
    it('serves the second read from the cache; fresh=true recomputes and replaces it', async () => {
      const first = await read(ctx.ownerToken, `?date=${dayFromToday(3)}`);
      const second = await read(ctx.ownerToken, `?date=${dayFromToday(3)}`);
      expect(second.generated_at).toBe(first.generated_at);
      const fresh = await read(ctx.ownerToken, `?date=${dayFromToday(3)}&fresh=true`);
      expect(fresh.generated_at).not.toBe(first.generated_at);
      expect((await read(ctx.ownerToken, `?date=${dayFromToday(3)}`)).generated_at).toBe(fresh.generated_at);
    });

    /** Reads (and so caches) the dashboard, runs the write, and reads again: the cache was cleared by the write. */
    const across = async (write: () => Promise<unknown>) => {
      const before = await read(ctx.ownerToken);
      expect((await read(ctx.ownerToken)).generated_at).toBe(before.generated_at);
      await write();
      const after = await read(ctx.ownerToken);
      expect(after.generated_at).not.toBe(before.generated_at);
      return { before, after };
    };
    const billing = () => billingWrites(app, ctx.ownerToken);

    it('a check-in shows at the next read', async () => {
      const { before, after } = await across(() => api.post(ctx.ownerToken, `appointments/${ids.later}/check-in`));
      expect(after.appointments!.waiting).toBe(before.appointments!.waiting + 1);
    });

    // 039 (MVP v1.35 §8 rule 22, §15 rule 1): a check-in while the consultation is due waits at the desk.
    it('a check-in that waits at the desk shows at the next read as awaiting payment, not waiting', async () => {
      await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { new_consultation_fee: 100 } });
      try {
        const { before, after } = await across(() => api.post(ctx.ownerToken, `appointments/${ids.next2}/check-in`));
        expect(after.appointments!.awaiting_payment).toBe(before.appointments!.awaiting_payment + 1);
        expect(after.appointments!.waiting).toBe(before.appointments!.waiting);
        expect(after.appointments!.total).toBe(before.appointments!.total);
      } finally {
        await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { new_consultation_fee: null } });
      }
    });

    it('a payment and a refund show at the next read', async () => {
      let paymentId = '';
      const paid = await across(async () => {
        paymentId = await billing().pay(ids.invoiceB, '10.00', 'cash');
      });
      expect(paid.after.money.revenue_today.patients).toBe('710.00');
      expect(paid.after.money.outstanding).toBe('640.00');
      const refunded = await across(() => billing().refund(paymentId, '5.00'));
      expect(refunded.after.money.revenue_today.patients).toBe('705.00');
    });

    it('an invoice issued and then cancelled shows at the next read', async () => {
      const draft = await billing().draft((await newPatient({ branchId: ctx.branchId })).id, [{ description: 'Whitening', unit_price: 40 }]);
      const issued = await across(() => billing().issue(draft));
      expect(issued.after.money.outstanding).toBe((Number(issued.before.money.outstanding) + 40).toFixed(2));
      expect(issued.after.money.month_to_date.net_billed).toBe((Number(issued.before.money.month_to_date.net_billed) + 40).toFixed(2));
      const cancelled = await across(() => billing().cancel(draft));
      expect(cancelled.after.money.outstanding).toBe(issued.before.money.outstanding);
      expect(cancelled.after.money.month_to_date.net_billed).toBe(issued.before.money.month_to_date.net_billed);
    });

    it('a credit note and an insurer payment show at the next read', async () => {
      const credited = await across(() => billing().credit(ids.invoiceB, { patient_amount: '20.00' }));
      expect(credited.after.money.outstanding).toBe((Number(credited.before.money.outstanding) - 20).toFixed(2));
      expect(credited.after.money.month_to_date.net_billed).toBe((Number(credited.before.money.month_to_date.net_billed) - 20).toFixed(2));
      const insurer = await across(() => billing().insurerPay(companyId, '100.00', day));
      expect(insurer.after.money.revenue_today.insurers).toBe('1100.00');
    });

    it('a patient registration shows at the next read', async () => {
      const { before, after } = await across(async () => {
        const res = await api.post(ctx.ownerToken, 'patients', {
          branch_id: ctx.branchId, first_name: 'Nour', last_name: 'Registered', phone: '+966500077001', gender: 'female', date_of_birth: '1992-04-01',
        });
        expect(res.body).toMatchObject({ status: 'success' });
      });
      expect(after.patients!.new_today).toBe(before.patients!.new_today + 1);
    });

    it('answers with the cache store down — the figures are computed directly (§21 Reporting #16, FR-034)', async () => {
      // Only the report cache is down: sessions (026 — the revocation check in `authenticate`) still need their own Redis keys.
      const realGet = redis.get.bind(redis);
      const get = jest.spyOn(redis, 'get').mockImplementation(((key: string, ...rest: unknown[]) =>
        key.startsWith('org:') ? Promise.reject(new Error('Connection is closed.')) : (realGet as (...a: unknown[]) => unknown)(key, ...rest)) as never);
      const set = jest.spyOn(redis, 'set').mockRejectedValue(new Error('Connection is closed.'));
      try {
        const data = await read(ctx.ownerToken);
        expect(data.appointments).toMatchObject({ completed: 3 });
        expect(data.money.revenue_today.insurers).toEqual(expect.any(String));
        const revenue = await request(app).get(`/api/v1/reports/revenue?from=${day}&to=${day}`).set(bearer(ctx.ownerToken));
        expect(revenue.status).toBe(200);
        expect(revenue.body.data.totals.collected_insurers).toEqual(expect.any(String));
        expect(get).toHaveBeenCalled();
        expect(set).toHaveBeenCalled();
      } finally {
        get.mockRestore();
        set.mockRestore();
      }
    });
  });
});
