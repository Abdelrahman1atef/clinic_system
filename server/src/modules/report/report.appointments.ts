import { personRef, type PersonRef } from '../../shared/person';
import { bucketOf, buckets, isSettled, rate, type GroupBy, type Range } from '../../shared/report-periods';
import { dateInZone } from '../../shared/time';
import { migrationFinishedAt } from '../billing/billing.repository';
import * as repo from './report.repository';
import { COMMUNICATION_MIGRATION, COMMUNICATION_MIGRATION_FALLBACK, REPEAT_NO_SHOW_THRESHOLD, REPEAT_PATIENTS_LIMIT } from './report.constants';

/**
 * 025 US4 (MVP v1.20 §15 *Reporting Amendment* rules 8–9, definitions *Reschedule move*, *Settled appointment*, *Not
 * closed*, *Reminded appointment*; research R13; §21 Reporting #1–#3, #18): appointments by status with the reschedule
 * moves apart, the no-show and cancellation rates over settled appointments, per provider, the trend, the reminders'
 * effect; and the no-show list with its rebookings and the repeat patients.
 */

/** 039 (MVP v1.35 §15): Awaiting payment (§8 rule 22) has its own column, between Confirmed and Checked-in. */
export const APPOINTMENT_STATUSES = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Definition *Not closed*: a past appointment still in one of these. */
const OPEN_STATUSES: readonly string[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'];

/** The filters of one appointment or no-show answer. */
export interface PracticeInput {
  organization_id: string;
  timezone: string;
  /** The clinic's first day of the week (0 Sunday … 6 Saturday): a weekly bucket starts here. */
  week_starts_on: number;
  /** The organisation's today — what is settled. */
  today: string;
  from: string;
  to: string;
  group_by: GroupBy;
  branch_id: string | null;
  /** A provider filter, or the doctor's own scope. */
  provider_id: string | null;
}

const scopeOf = (input: PracticeInput): repo.PracticeScope => ({ organization_id: input.organization_id, branch_id: input.branch_id, provider_id: input.provider_id });

// ---- reminders start (§21 Reporting #18) ----------------------------------------------------------------------------

let remindersSince: Date | undefined;

/** When this database received the communication migration (023), read once per process; its own time when unknown. */
const remindersStartedAt = async (): Promise<Date> => {
  if (!remindersSince) remindersSince = (await migrationFinishedAt(COMMUNICATION_MIGRATION)) ?? COMMUNICATION_MIGRATION_FALLBACK;
  return remindersSince;
};

// ---- counting -------------------------------------------------------------------------------------------------------

interface Counts {
  by_status: Record<AppointmentStatus, number>;
  total: number;
  completed: number;
  cancelled: number;
  no_show: number;
  rescheduled: number;
  settled: number;
  not_closed: number;
  reminded: number;
  reminded_no_show: number;
  not_reminded: number;
  not_reminded_no_show: number;
}

const emptyCounts = (): Counts => ({
  by_status: Object.fromEntries(APPOINTMENT_STATUSES.map((s) => [s, 0])) as Record<AppointmentStatus, number>,
  total: 0, completed: 0, cancelled: 0, no_show: 0, rescheduled: 0, settled: 0, not_closed: 0,
  reminded: 0, reminded_no_show: 0, not_reminded: 0, not_reminded_no_show: 0,
});

/**
 * Adds one group of appointments. A reschedule move counts only as *rescheduled* (§21 Reporting #2); every other one in
 * its status and the total; *settled* per `isSettled` on the organisation's today; a settled one dated before today and
 * still open is *not closed* (#3); settled ones are split by whether a reminder reached the patient.
 */
const add = (c: Counts, row: repo.AppointmentCountRow, today: string) => {
  if (row.is_move) {
    c.rescheduled += row.count;
    return;
  }
  const status = row.status as AppointmentStatus;
  if (status in c.by_status) c.by_status[status] += row.count;
  c.total += row.count;
  if (status === 'completed') c.completed += row.count;
  if (status === 'cancelled') c.cancelled += row.count;
  if (status === 'no_show') c.no_show += row.count;
  if (!isSettled(row.day, status, today)) return;
  c.settled += row.count;
  if (row.day < today && OPEN_STATUSES.includes(status)) c.not_closed += row.count;
  if (row.reminded) {
    c.reminded += row.count;
    if (status === 'no_show') c.reminded_no_show += row.count;
  } else {
    c.not_reminded += row.count;
    if (status === 'no_show') c.not_reminded_no_show += row.count;
  }
};

const countAll = (rows: repo.AppointmentCountRow[], today: string, keep: (row: repo.AppointmentCountRow) => boolean = () => true) => {
  const c = emptyCounts();
  for (const row of rows) if (keep(row)) add(c, row, today);
  return c;
};

/** Rule 8 rates: no-shows ÷ settled and cancelled ÷ settled — `null` when nothing is settled (§21 Reporting #1). */
const ratesOf = (c: Counts) => ({ no_show_rate: rate(c.no_show, c.settled), cancellation_rate: rate(c.cancelled, c.settled) });

/**
 * `GET /reports/appointments` — rule 8 (without `generated_at` and `ReportMeta`, which the service adds): status counts,
 * reschedule moves, settled and not closed, the rates and their comparison, the reminders (only for a period ending on or
 * after the day reminders started), every provider (every active one with zeros, and anyone with appointments; one with
 * a provider filter — decision I21) and the trend.
 */
export const appointmentsAnswer = async (input: PracticeInput, comparison: Range) => {
  const scope = scopeOf(input);
  const started = dateInZone(await remindersStartedAt(), input.timezone);
  const available = input.to >= started;
  const [rows, previousRows] = await Promise.all([
    repo.appointmentCountRows(scope, input, available),
    repo.appointmentCountRows(scope, comparison, false),
  ]);

  const all = countAll(rows, input.today);
  const previous = countAll(previousRows, input.today);

  // Per provider: every active provider of the organisation and anyone with appointments in the period.
  const withRows = [...new Set(rows.map((r) => r.provider_id))];
  const people = await repo.findProviders(input.organization_id, input.provider_id ? [input.provider_id] : withRows);
  const listed = input.provider_id ? people.filter((p) => p.id === input.provider_id) : people;
  const by_provider = listed
    .map((person) => {
      const c = countAll(rows, input.today, (r) => r.provider_id === person.id);
      return {
        provider: { ...personRef(person), is_active: person.status === 'active' } as PersonRef & { is_active: boolean },
        total: c.total,
        completed: c.completed,
        cancelled: c.cancelled,
        no_show: c.no_show,
        rescheduled: c.rescheduled,
        settled: c.settled,
        ...ratesOf(c),
      };
    })
    .sort((a, b) => b.total - a.total || a.provider.name.localeCompare(b.provider.name) || a.provider.id.localeCompare(b.provider.id));

  const trend = buckets(input.from, input.to, input.group_by, input.week_starts_on).map((bucket) => {
    const c = countAll(rows, input.today, (r) => bucketOf(r.day, input.group_by, input.week_starts_on) === bucket.period);
    return { ...bucket, total: c.total, completed: c.completed, cancelled: c.cancelled, no_show: c.no_show };
  });

  return {
    by_status: all.by_status,
    total: all.total,
    rescheduled: all.rescheduled,
    settled: all.settled,
    not_closed: all.not_closed,
    ...ratesOf(all),
    previous: { total: previous.total, ...ratesOf(previous) },
    // `since`: the local day reminder figures start (the client's *Reminder figures start on …* — decision I22).
    reminders: available
      ? {
          available: true,
          since: started,
          reminded: all.reminded,
          reminded_no_show_rate: rate(all.reminded_no_show, all.reminded),
          not_reminded: all.not_reminded,
          not_reminded_no_show_rate: rate(all.not_reminded_no_show, all.not_reminded),
        }
      : { available: false, since: started, reminded: null, reminded_no_show_rate: null, not_reminded: null, not_reminded_no_show_rate: null },
    by_provider,
    trend,
  };
};

// ---- no-shows (rule 9) ----------------------------------------------------------------------------------------------

const nameOf = (first: string, last: string, first_ar: string | null, last_ar: string | null) =>
  personRef({ id: '', first_name: first, last_name: last, first_name_ar: first_ar, last_name_ar: last_ar });

/**
 * `GET /reports/no-shows` — rule 9 (without `generated_at` and `ReportMeta`): one page of the period's no-shows, newest
 * first, each with its rebooking, the total, and the patients with a no-show in the period and 3 or more in all.
 */
export const noShowsAnswer = async (input: PracticeInput, page: { skip: number; take: number }) => {
  const scope = scopeOf(input);
  const [rows, total, repeat] = await Promise.all([
    repo.noShowRows(scope, input, page),
    repo.countNoShows(scope, input),
    repo.repeatNoShowRows(scope, input, REPEAT_NO_SHOW_THRESHOLD, REPEAT_PATIENTS_LIMIT),
  ]);
  return {
    items: rows.map((r) => {
      const patient = nameOf(r.patient_first_name, r.patient_last_name, r.patient_first_name_ar, r.patient_last_name_ar);
      const provider = nameOf(r.provider_first_name, r.provider_last_name, r.provider_first_name_ar, r.provider_last_name_ar);
      return {
        appointment: { id: r.id, appointment_number: r.appointment_number, date: r.date, start_time: r.start_time },
        patient: { id: r.patient_id, patient_number: r.patient_number, name: patient.name, name_ar: patient.name_ar, phone: r.phone, no_show_count: r.no_show_count },
        provider: { id: r.provider_id, name: provider.name, name_ar: provider.name_ar },
        rebooked_by: r.rebooked_id
          ? { id: r.rebooked_id, appointment_number: r.rebooked_number ?? '', date: r.rebooked_date ?? '', status: r.rebooked_status ?? '' }
          : null,
      };
    }),
    total,
    skip: page.skip,
    take: page.take,
    repeat_patients: repeat.map((r) => {
      const { name, name_ar } = nameOf(r.first_name, r.last_name, r.first_name_ar, r.last_name_ar);
      return {
        patient: { id: r.patient_id, patient_number: r.patient_number, name, name_ar, phone: r.phone },
        no_show_count: r.no_show_count,
        last_no_show_date: r.last_no_show_date,
      };
    }),
  };
};
