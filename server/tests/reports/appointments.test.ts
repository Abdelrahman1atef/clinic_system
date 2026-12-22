import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { COMMUNICATION_MIGRATION } from '../../src/modules/report/report.constants';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { fixClock, insertAppointments, newPatient, pinMigration, realClock, type AppointmentRow } from './fixtures';

type Status = 'scheduled' | 'confirmed' | 'awaiting_payment' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

interface ProviderRow {
  provider: { id: string; name: string; name_ar: string | null; is_active: boolean };
  total: number;
  completed: number;
  cancelled: number;
  no_show: number;
  rescheduled: number;
  settled: number;
  no_show_rate: number | null;
  cancellation_rate: number | null;
}

interface Appointments {
  generated_at: string;
  scope: string;
  filters: { from: string; to: string; group_by: string; branch_id: string | null; provider_id: string | null };
  comparison: { from: string; to: string } | null;
  by_status: Record<Status, number>;
  total: number;
  rescheduled: number;
  settled: number;
  not_closed: number;
  no_show_rate: number | null;
  cancellation_rate: number | null;
  previous: { total: number; no_show_rate: number | null; cancellation_rate: number | null } | null;
  reminders: { available: boolean; reminded: number | null; reminded_no_show_rate: number | null; not_reminded: number | null; not_reminded_no_show_rate: number | null };
  by_provider: ProviderRow[];
  trend: { period: string; from: string; to: string; total: number; completed: number; cancelled: number; no_show: number }[];
}

/**
 * 025 US4 (FR-019–FR-021; MVP v1.20 §15 rule 8, definitions *Reschedule move*, *Settled appointment*, *Not closed*,
 * *Reminded appointment*; §21 Reporting #1–#3, #18): October 2026 on the reports' clock (today 8 October, 10:00).
 *
 * 100 appointments: 5 reschedule moves (cancelled 3 Oct, each named by a replacement on 12 Oct) and 95 others — 80
 * settled (58 completed, 12 cancelled, 8 no-shows, 2 still scheduled on 5 Oct = not closed) and 15 not settled (today:
 * 3 scheduled, 1 checked in, 1 in progress; later: 6 scheduled incl. the 5 replacements, 4 confirmed). The doctor: 30
 * completed, 6 cancelled, 3 no-shows, the 2 not closed, 2 moves; the other doctor the rest. Reminders reached 48 completed
 * and 2 no-shows (50 reminded, 2 no-shows → 4 %); the other 30 settled had none (6 no-shows → 20 %) — a failed, a skipped
 * and a queued reminder and a sent confirmation do not count. September: 4 completed and 1 no-show.
 */
describe('GET /reports/appointments', () => {
  let ctx: CycleContext;
  let northId: string;
  let restoreMigration: () => Promise<void>;
  const OCTOBER = 'from=2026-10-01&to=2026-10-31';
  const get = (token: string, query: string) => request(app).get(`/api/v1/reports/appointments?${query}`).set(bearer(token));
  const read = async (query: string, token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as Appointments;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-08', '10:00');
    // Reminder figures exist from the day the communication migration was applied: 8 October 2026 (§21 Reporting #18).
    restoreMigration = await pinMigration(COMMUNICATION_MIGRATION, new Date('2026-10-08T05:00:00.000Z'));
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    const D = ctx.doctor.id;
    const O = ctx.otherDoctor.id;
    const patients = await Promise.all([1, 2, 3].map(() => newPatient({ branchId: ctx.branchId })));
    let turn = 0;
    const row = (date: string, status: Status, providerId: string, extra: Partial<AppointmentRow> = {}): AppointmentRow => {
      turn += 1;
      return { date, status, providerId, patientId: patients[turn % 3].id, branchId: ctx.branchId, ...extra };
    };
    const many = (n: number, date: string, status: Status, providerId: string) => Array.from({ length: n }, () => row(date, status, providerId));

    // Settled: 58 completed (48 of them reminded), 12 cancelled, 8 no-shows (2 reminded), 2 not closed.
    const completed = await insertAppointments(ctx.userId, [
      ...many(10, '2026-10-01', 'completed', D), ...many(10, '2026-10-04', 'completed', D), ...many(10, '2026-10-06', 'completed', D),
      ...many(10, '2026-10-02', 'completed', O), ...many(10, '2026-10-05', 'completed', O), ...many(6, '2026-10-07', 'completed', O),
      ...many(2, '2026-10-08', 'completed', O),
    ]);
    const cancelled = await insertAppointments(ctx.userId, [...many(6, '2026-10-01', 'cancelled', D), ...many(6, '2026-10-06', 'cancelled', O)]);
    const noShows = await insertAppointments(ctx.userId, [
      row('2026-10-02', 'no_show', D), row('2026-10-04', 'no_show', D), row('2026-10-06', 'no_show', D),
      row('2026-10-01', 'no_show', O), row('2026-10-03', 'no_show', O), row('2026-10-05', 'no_show', O), row('2026-10-07', 'no_show', O), row('2026-10-08', 'no_show', O),
    ]);
    await insertAppointments(ctx.userId, many(2, '2026-10-05', 'scheduled', D));
    // Five reschedule moves (§21 Reporting #2) and their replacements on 12 October.
    const moves = await insertAppointments(ctx.userId, [...many(2, '2026-10-03', 'cancelled', D), ...many(3, '2026-10-03', 'cancelled', O)]);
    await insertAppointments(ctx.userId, moves.map((id) => row('2026-10-12', 'scheduled', O, { rescheduledFrom: id })));
    // Not settled: today's open ones and later bookings.
    const later = await insertAppointments(ctx.userId, [
      row('2026-10-08', 'scheduled', O, { startTime: '11:00' }), row('2026-10-08', 'scheduled', O, { startTime: '11:30' }), row('2026-10-08', 'scheduled', O, { startTime: '12:00' }),
      row('2026-10-08', 'checked_in', O), row('2026-10-08', 'in_progress', O),
      row('2026-10-15', 'scheduled', O), ...many(4, '2026-10-20', 'confirmed', O),
    ]);
    // The comparison period (September) and another month at two branches.
    await insertAppointments(ctx.userId, [...many(4, '2026-09-15', 'completed', D), row('2026-09-15', 'no_show', D)]);
    const northPatient = await newPatient({ branchId: northId });
    await insertAppointments(ctx.userId, [
      { date: '2026-11-03', status: 'scheduled', providerId: O, patientId: northPatient.id, branchId: northId },
      ...many(2, '2026-11-03', 'scheduled', D),
    ]);

    // 023 messages: reminders that reached the patient, and the ones that do not count.
    const message = (appointmentId: string, trigger: string, status: string, templateType = 'appointment_reminder') => ({
      branch_id: ctx.branchId, patient_id: patients[0].id, template_type: templateType as 'appointment_reminder', trigger: trigger as 'appointment_reminder_24h',
      channel: 'whatsapp' as const, recipient: '+966500000001', body: 'Reminder', status: status as 'sent', related_entity_type: 'appointment' as const,
      related_entity_id: appointmentId,
    });
    const reminded = [...completed.slice(0, 48), noShows[0], noShows[1]];
    await prisma.message.createMany({
      data: [
        ...reminded.map((id, i) => message(id, i % 2 ? 'appointment_reminder_2h' : 'appointment_reminder_24h', ['sent', 'delivered', 'read'][i % 3])),
        // Both reminders of one appointment: still one reminded appointment.
        message(completed[0], 'appointment_reminder_2h', 'delivered'),
        message(completed[48], 'appointment_reminder_24h', 'failed'),
        message(completed[49], 'appointment_reminder_2h', 'skipped'),
        message(completed[50], 'appointment_reminder_24h', 'queued'),
        message(completed[51], 'appointment_confirmation', 'delivered', 'appointment_confirmation'),
        message(noShows[2], 'appointment_reminder_24h', 'failed'),
        // A reminder of a booking still ahead (not settled).
        message(later[6], 'appointment_reminder_24h', 'sent'),
      ],
    });
    expect(cancelled).toHaveLength(12);
  });
  afterAll(async () => {
    await restoreMigration();
    realClock();
    await disconnectDb();
  });

  it('counts every status apart from the reschedule moves, which count only as rescheduled (scenario 1, §21 Reporting #2)', async () => {
    const data = await read(OCTOBER);
    expect(data).toMatchObject({ scope: 'all', filters: { from: '2026-10-01', to: '2026-10-31', group_by: 'day', branch_id: null, provider_id: null } });
    expect(data.by_status).toEqual({ scheduled: 11, confirmed: 4, awaiting_payment: 0, checked_in: 1, in_progress: 1, completed: 58, cancelled: 12, no_show: 8 });
    expect(data.total).toBe(95);
    expect(data.rescheduled).toBe(5);
  });

  it('works the rates out over settled appointments only; past ones never closed are not closed (scenario 2, §21 Reporting #3)', async () => {
    const data = await read(OCTOBER);
    expect(data.settled).toBe(80);
    expect(data.not_closed).toBe(2);
    expect(data.no_show_rate).toBe(0.1);
    expect(data.cancellation_rate).toBe(0.15);
  });

  it('compares with the previous whole month', async () => {
    const data = await read(OCTOBER);
    expect(data.comparison).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(data.previous).toEqual({ total: 5, no_show_rate: 0.2, cancellation_rate: 0 });
  });

  it('gives each doctor\'s figures and rates (scenario 3)', async () => {
    const data = await read(OCTOBER);
    const of = (id: string) => data.by_provider.find((r) => r.provider.id === id);
    expect(of(ctx.doctor.id)).toMatchObject({
      total: 41, completed: 30, cancelled: 6, no_show: 3, rescheduled: 2, settled: 41, no_show_rate: 0.0732, cancellation_rate: 0.1463,
      provider: { id: ctx.doctor.id, name: 'doctor User', is_active: true },
    });
    expect(of(ctx.otherDoctor.id)).toMatchObject({ total: 54, completed: 28, cancelled: 6, no_show: 5, rescheduled: 3, settled: 39, no_show_rate: 0.1282, cancellation_rate: 0.1538 });
    // Every active provider is listed (zeros allowed), busiest first.
    expect(of(ctx.userId)).toMatchObject({ total: 0, settled: 0, no_show_rate: null, cancellation_rate: null });
    expect(data.by_provider.map((r) => r.provider.id).slice(0, 2)).toEqual([ctx.otherDoctor.id, ctx.doctor.id]);
    expect(data.by_provider.reduce((sum, r) => sum + r.total, 0)).toBe(data.total);
  });

  it('counts the settled appointments reminded, and the no-show rate with and without a reminder (scenario 4, FR-021)', async () => {
    const data = await read(OCTOBER);
    expect(data.reminders).toEqual({ available: true, since: '2026-10-08', reminded: 50, reminded_no_show_rate: 0.04, not_reminded: 30, not_reminded_no_show_rate: 0.2 });
  });

  it('has no reminder figures for a period before reminders existed (§21 Reporting #18)', async () => {
    const september = await read('from=2026-09-01&to=2026-09-30');
    expect(september.reminders).toEqual({ available: false, since: '2026-10-08', reminded: null, reminded_no_show_rate: null, not_reminded: null, not_reminded_no_show_rate: null });
    expect(september.total).toBe(5);
    // A period ending on the day reminders started has them.
    expect((await read('from=2026-09-01&to=2026-10-08')).reminders.available).toBe(true);
  });

  it('trends per bucket, every bucket listed and clipped to the period', async () => {
    const weeks = await read(`${OCTOBER}&group_by=week`);
    // Owner decision 2026-12-22: the weeks are the clinic's weeks — Saturday first by default — so October's first week
    // ends on Friday 2 October, the appointments of Saturday 3 October move into the second week, and Saturday 31 October
    // is a week of its own. The period's totals are unchanged: 95 appointments, 58 completed, 12 cancelled, 8 no-shows.
    expect(weeks.trend).toEqual([
      { period: '2026-09-26', from: '2026-10-01', to: '2026-10-02', total: 28, completed: 20, cancelled: 6, no_show: 2 },
      { period: '2026-10-03', from: '2026-10-03', to: '2026-10-09', total: 57, completed: 38, cancelled: 6, no_show: 6 },
      { period: '2026-10-10', from: '2026-10-10', to: '2026-10-16', total: 6, completed: 0, cancelled: 0, no_show: 0 },
      { period: '2026-10-17', from: '2026-10-17', to: '2026-10-23', total: 4, completed: 0, cancelled: 0, no_show: 0 },
      { period: '2026-10-24', from: '2026-10-24', to: '2026-10-30', total: 0, completed: 0, cancelled: 0, no_show: 0 },
      { period: '2026-10-31', from: '2026-10-31', to: '2026-10-31', total: 0, completed: 0, cancelled: 0, no_show: 0 },
    ]);
    const days = await read(OCTOBER);
    expect(days.trend).toHaveLength(31);
    expect(days.trend.find((r) => r.period === '2026-10-03')).toEqual({ period: '2026-10-03', from: '2026-10-03', to: '2026-10-03', total: 1, completed: 0, cancelled: 0, no_show: 1 });
  });

  it('answers nothing settled with "—" rates (§21 Reporting #1) — a future period shows its bookings only', async () => {
    const future = await read('from=2026-10-11&to=2026-10-24');
    expect(future).toMatchObject({ total: 10, settled: 0, not_closed: 0, no_show_rate: null, cancellation_rate: null });
    expect(future.by_status).toMatchObject({ scheduled: 6, confirmed: 4 });
    const empty = await read('from=2027-02-01&to=2027-02-28');
    expect(empty).toMatchObject({ total: 0, rescheduled: 0, settled: 0, no_show_rate: null, cancellation_rate: null });
  });

  it('narrows to a provider and to a branch', async () => {
    const doctor = await read(`${OCTOBER}&provider_id=${ctx.doctor.id}`);
    expect(doctor.filters.provider_id).toBe(ctx.doctor.id);
    expect(doctor).toMatchObject({ total: 41, rescheduled: 2, settled: 41, not_closed: 2, no_show_rate: 0.0732 });
    expect(doctor.by_provider.map((r) => r.provider.id)).toEqual([ctx.doctor.id]);
    // The doctor's 30 completed and 2 of their no-shows were reminded; their cancelled, third no-show and not closed were not.
    expect(doctor.reminders).toEqual({ available: true, since: '2026-10-08', reminded: 32, reminded_no_show_rate: 0.0625, not_reminded: 9, not_reminded_no_show_rate: 0.1111 });

    const november = 'from=2026-11-01&to=2026-11-30';
    expect((await read(november)).total).toBe(3);
    expect((await read(`${november}&branch_id=${northId}`)).total).toBe(1);
    expect((await read(`${november}&branch_id=${ctx.branchId}`)).total).toBe(2);
  });

  it('gives the doctor their own appointments; refuses another provider, the accountant and the front desk (rule 3)', async () => {
    const own = await read(OCTOBER, ctx.doctor.token);
    expect(own.scope).toBe('summary');
    expect(own.filters.provider_id).toBe(ctx.doctor.id);
    expect(own.total).toBe(41);
    expect((await get(ctx.doctor.token, `${OCTOBER}&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
    expect((await get(ctx.accountant.token, OCTOBER)).status).toBe(403);
    expect((await get(ctx.receptionist.token, OCTOBER)).status).toBe(403);
    expect((await request(app).get(`/api/v1/reports/appointments?${OCTOBER}`)).status).toBe(401);
  });

  // 039 (MVP v1.35 §8 rule 22, §15 *Not closed*): Awaiting payment is a status of its own, open until the patient is admitted.
  it('counts Awaiting payment in its own column; a past one never admitted is not closed', async () => {
    const patient = await newPatient({ branchId: ctx.branchId });
    await insertAppointments(ctx.userId, [
      { date: '2026-08-12', status: 'awaiting_payment', providerId: ctx.doctor.id, patientId: patient.id, branchId: ctx.branchId },
      { date: '2026-08-12', status: 'completed', providerId: ctx.doctor.id, patientId: patient.id, branchId: ctx.branchId, startTime: '10:00' },
    ]);
    const august = await read('from=2026-08-01&to=2026-08-31');
    expect(august.by_status).toMatchObject({ awaiting_payment: 1, completed: 1, checked_in: 0 });
    expect(august).toMatchObject({ total: 2, settled: 2, not_closed: 1 });
  });

  it('refuses a malformed period (422)', async () => {
    expect((await get(ctx.ownerToken, 'from=2026-10-31&to=2026-10-01')).status).toBe(422);
    expect((await get(ctx.ownerToken, 'from=2026-01-01&to=2026-12-31&group_by=day')).status).toBe(422);
    expect((await get(ctx.ownerToken, `${OCTOBER}&group_by=year`)).status).toBe(422);
  });
});
