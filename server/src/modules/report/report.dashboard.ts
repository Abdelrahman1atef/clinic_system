
import { rate } from '../../shared/report-periods';
import { fromMinutes, zonedDateTime } from '../../shared/time';
import { todayStats } from '../appointment/appointment.today';
import * as repo from './report.repository';
import { UPCOMING_WINDOW_MINUTES, type ReportScope } from './report.constants';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 025 US1 (MVP v1.20 §15 *Reporting Amendment* rule 1; research R4, R14): the day's figures of a branch. The appointment
 * figures start from 021's `todayStats` — the waiting list's very rows (FR-002) — and add the cancelled ones split into
 * reschedule moves and the rest, and *upcoming in the next hour*; then the day's registrations and money. The accountant
 * (`financial`) gets the money only; the doctor (`summary`) their own appointments, the new patients among them and the
 * money attributed to them, without insurer figures.
 */

export interface DashboardInput {
  organization_id: string;
  timezone: string;
  /** The organisation's today and the instant of the answer (the reports' clock). */
  today: string;
  now: Date;
  branch_id: string;
  date: string;
  scope: ReportScope;
  actor: { id: string; organization_id: string; branch_id: string };
}

const cents = (value: string | null | undefined) => toUnits(value ?? '0');

/** Σ payments − Σ refunds of a set of rows, in cents. */
const patientNet = (rows: repo.PaymentRow[]) => rows.reduce((sum, r) => sum + (r.kind === 'refund' ? -1 : 1) * cents(r.amount), 0);
const sumOf = <T>(rows: T[], pick: (row: T) => string) => rows.reduce((sum, r) => sum + cents(pick(r)), 0);

const appointmentFigures = async (input: DashboardInput) => {
  const own = input.scope === 'summary';
  const provider_id = own ? input.actor.id : null;
  // *Upcoming in the next hour* exists only for today: scheduled or confirmed, starting from now to now + 60 minutes.
  const isToday = input.date === input.today;
  const clock = zonedDateTime(input.now, input.timezone).minutes;
  const end = clock + UPCOMING_WINDOW_MINUTES;
  // `HH:mm` strings compare in time order; past midnight the window ends with the day.
  const window = { from: fromMinutes(clock), to: end >= 24 * 60 ? '24:00' : fromMinutes(end) };
  const [stats, extra] = await Promise.all([
    todayStats({ date: input.date, branch_id: input.branch_id }, input.actor, own ? 'own' : 'all'),
    repo.dayAppointmentCounts(input.branch_id, input.date, provider_id, window),
  ]);
  return {
    // Every status but reschedule moves: what still stands (`booked`) and the cancellations that were not moves.
    total: stats.booked + extra.cancelled,
    upcoming_next_hour: isToday ? extra.upcoming : null,
    // 039 (MVP v1.35 §15 rule 1, §8 rule 22): at the desk, awaiting payment.
    awaiting_payment: stats.awaiting_payment,
    waiting: stats.waiting,
    in_chair: stats.in_chair,
    completed: stats.done,
    cancelled: extra.cancelled,
    no_show: stats.no_show,
    rescheduled: extra.rescheduled,
    new_consultations: stats.new_consultations,
    follow_ups: stats.follow_ups,
  };
};

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

const moneyFigures = async (input: DashboardInput) => {
  const own = input.scope === 'summary';
  const scope: repo.MoneyScope = { organization_id: input.organization_id, branch_id: input.branch_id, provider_id: own ? input.actor.id : null };
  const day: repo.Period = { timezone: input.timezone, from: input.date, to: input.date };
  const month: repo.Period = { timezone: input.timezone, from: monthStart(input.date), to: input.date };
  const [dayPayments, dayInsurers, balances, insurersOwe, billed, credits, monthPayments, monthInsurers] = await Promise.all([
    repo.paymentRows(scope, day),
    own ? Promise.resolve([]) : repo.insurerPaymentRows(scope, day),
    repo.outstandingOf(scope, input.today),
    own ? Promise.resolve(null) : repo.insurersOweOf(scope),
    repo.billedRows(scope, month),
    repo.creditNoteRows(scope, month),
    repo.paymentRows(scope, month),
    own ? Promise.resolve([]) : repo.insurerPaymentRows(scope, month),
  ]);

  const patients = patientNet(dayPayments);
  const insurers = sumOf(dayInsurers, (r) => r.amount);
  const netBilled = sumOf(billed, (r) => r.billed) - sumOf(credits, (r) => r.amount);
  const collected = patientNet(monthPayments) + sumOf(monthInsurers, (r) => r.amount);
  return {
    revenue_today: { total: fromUnits(patients + insurers), patients: fromUnits(patients), insurers: own ? null : fromUnits(insurers) },
    outstanding: fromUnits(cents(balances.outstanding)),
    overdue: fromUnits(cents(balances.overdue)),
    insurers_owe: insurersOwe === null ? null : fromUnits(cents(insurersOwe)),
    month_to_date: { from: month.from, to: month.to, net_billed: fromUnits(netBilled), collected: fromUnits(collected), collection_ratio: rate(collected, netBilled) },
  };
};

/** Rule 1's answer (without `generated_at`, `scope`, `currency`, which the service adds). */
export const buildDashboard = async (input: DashboardInput) => {
  const financial = input.scope === 'financial';
  const own = input.scope === 'summary';
  const [appointments, newToday, money] = await Promise.all([
    financial ? Promise.resolve(null) : appointmentFigures(input),
    financial
      ? Promise.resolve(null)
      : repo.registrationsOn(input.branch_id, { timezone: input.timezone, from: input.date, to: input.date }, own ? input.actor.id : null),
    moneyFigures(input),
  ]);
  return { appointments, patients: newToday === null ? null : { new_today: newToday }, money };
};
