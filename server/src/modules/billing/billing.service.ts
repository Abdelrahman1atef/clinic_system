import { logger } from '../../config/logger';
import { AppError, forbidden, notFound } from '../../shared/errors';

import { personRef } from '../../shared/person';
import { addDays, dateInZone, fromMinutes, isoDate, nowInZone, parseDate, startOfDayInZone, zonedDateTime } from '../../shared/time';
import { JOB_STATUSES } from '../../shared/tenant-status';
import * as invoiceRepo from '../invoice/invoice.repository';
import { creditNoteRows } from '../report/report.repository';
import { BILLING_MIGRATION, BILLING_MIGRATION_FALLBACK, STALE_DRAFT_DAYS, type NoChargeReason, type VisitListState } from '../invoice/invoice.constants';
import * as repo from './billing.repository';
import { asOrganization } from '../../shared/jobs';
import { allowedBranchIds, branchInScope } from '../branch/branch.service';
import { runAsOrganization } from '../../shared/request-context';
import { amount, fromUnits, toUnits, zero } from '../../shared/currency-context';

/**
 * 022 US9-US10 (MVP v1.17 §12 rule 23): overdue marking (lazily on reads and by the hourly job), the daily cash summary and a
 * provider's income. This module reads invoices and payments through its own repository and is imported by the invoice
 * service for the lazy sweep, so it imports nothing from the invoice service.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}
/**
 * 050 (MVP v1.48 §20 note, FR-004): what a grant lets the reader see — `all` = everyone's; `self` = only the reader's own
 * (a doctor's Invoices Read (b) and Income Read (a), a Receptionist's Payments Read (a), any narrower custom grant). The
 * controllers map the grant scope explicitly: only `all` reads as everyone's, so a narrower scope never fails open.
 */
export type Scope = 'all' | 'self';

const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);

/**
 * Marks one organisation's issued or partially paid invoices past their due date with a patient balance overdue, comparing
 * with the organisation's local date (a read-time refresh). Returns the number of invoices changed.
 */
const markOverdueIn = async (organization_id: string): Promise<number> => {
  const org = await repo.organizationTimezone(organization_id);
  return org ? repo.markOverdueIn(org.id, nowInZone(org.timezone).date) : 0;
};

/**
 * 027 (P13, D-3): the daily job — organisations whose status lets jobs run, one at a time, each swept with its own id
 * and its own local date; a suspended or cancelled organisation is skipped. Returns the number of invoices changed.
 */
export const markOverdueForJob = async (): Promise<number> => {
  let changed = 0;
  for (const org of await repo.organizationsForJob(JOB_STATUSES)) {
    // Audit 2026-10-19 (A1-7): one clinic's failure (an unknown time zone, a lock time-out) never skips the clinics after it.
    try {
      changed += await asOrganization(org.id, () => repo.markOverdueIn(org.id, nowInZone(org.timezone).date));
    } catch (err) {
      logger.error('Overdue sweep failed for one organisation', { organization_id: org.id, error: (err as Error).message });
    }
  }
  return changed;
};

// ---- the daily cash summary (US9) -----------------------------------------------------------------------------------

interface Bucket {
  received: number;
  refunded: number;
}
const net = (b: Bucket) => b.received - b.refunded;
const figures = (b: Bucket) => ({ received: fromUnits(b.received), refunded: fromUnits(b.refunded), net: fromUnits(net(b)) });

/**
 * `GET /billing/cash-summary`: the day's payments by method and by receiver, refunds counted apart (and listed). 050 (MVP v1.48
 * §12 rule 25): under Payments Read (a) only the reader's own rows, so `by_receiver` holds the reader alone (fails closed).
 */
export const cashSummary = async (query: { date?: string; branch_id?: string }, actor: Actor, scope: Scope) => {
  const branch_id = await branchInScope(query.branch_id, actor);
  const date = query.date ?? nowInZone((await repo.organizationTimezone(actor.organization_id))?.timezone ?? 'Asia/Riyadh').date;
  const [rows, currency] = await Promise.all([
    repo.findDayPayments(actor.organization_id, branch_id, date, scope === 'all' ? undefined : actor.id),
    invoiceRepo.organizationCurrency(actor.organization_id),
  ]);

  const byMethod = new Map<string, Bucket>();
  const byReceiver = new Map<string, Bucket & { receiver: ReturnType<typeof personRef> }>();
  const total: Bucket = { received: 0, refunded: 0 };
  const present = (r: (typeof rows)[number]) => ({
    id: r.id,
    payment_number: r.payment_number,
    kind: r.kind,
    amount: amount(r.amount),
    payment_method: r.payment_method,
    reference_number: r.reference_number,
    refund_reason: r.refund_reason,
    invoice: r.invoice,
    patient: { ...personRef(r.patient), patient_number: r.patient.patient_number },
    receiver: personRef(r.receiver),
  });

  for (const r of rows) {
    const cents = toUnits(r.amount.toString());
    const key = r.kind === 'refund' ? 'refunded' : 'received';
    const m = byMethod.get(r.payment_method) ?? { received: 0, refunded: 0 };
    m[key] += cents;
    byMethod.set(r.payment_method, m);
    const u = byReceiver.get(r.received_by) ?? { received: 0, refunded: 0, receiver: personRef(r.receiver) };
    u[key] += cents;
    byReceiver.set(r.received_by, u);
    total[key] += cents;
  }

  return {
    date,
    branch_id,
    currency,
    by_method: [...byMethod].sort(([a], [b]) => a.localeCompare(b)).map(([method, b]) => ({ method, ...figures(b) })),
    by_receiver: [...byReceiver.values()].map((b) => ({ receiver: b.receiver, ...figures(b) })),
    payments: rows.filter((r) => r.kind !== 'refund').map(present),
    refunds: rows.filter((r) => r.kind === 'refund').map(present),
    total_received: fromUnits(total.received),
    total_refunded: fromUnits(total.refunded),
    net: fromUnits(net(total)),
  };
};

// ---- own collections (050, MVP v1.48 §12 rule 37) -------------------------------------------------------------------

export interface CollectionsQuery {
  date?: string;
  /** v1.53: a period instead of `date` (the validator refuses both, an end before the start and more than 31 days). */
  from?: string;
  to?: string;
  branch_id?: string;
  received_by?: string;
}

/**
 * `GET /billing/collections` (rule 37): the payment and refund rows one person recorded on one local day of the organisation
 * — by the instant they were recorded (`created_at`), never the payment date, which can be back-dated — on invoices of the
 * branch (the active one by default, 047). Under Payments Read (a) the person is always the reader (naming anyone else → 403);
 * a full Payments Read names any member (default: the reader; an unknown one → 404). A refund belongs to whoever recorded it.
 * Read-only: no audit entry and no report event, as the cash summary. v1.53 (clinic feedback 2026-10-30): a period `from`–`to`
 * of local days (one alone is that day) adds up the same way, with `by_day` — each day's figures and cash to hand over.
 */
export const collections = async (q: CollectionsQuery, actor: Actor, scope: Scope) => {
  if (scope !== 'all' && q.received_by && q.received_by !== actor.id) throw forbidden();
  const branch_id = await branchInScope(q.branch_id, actor);
  const cashierId = scope === 'all' ? (q.received_by ?? actor.id) : actor.id;
  const [cashier, branch, org, currency] = await Promise.all([
    repo.findCashier(cashierId, actor.organization_id),
    repo.findBranch(branch_id, actor.organization_id),
    repo.organizationTimezone(actor.organization_id),
    invoiceRepo.organizationCurrency(actor.organization_id),
  ]);
  if (!cashier) throw notFound('errors.not_found');
  const timezone = org?.timezone ?? 'Asia/Riyadh';
  const from = q.from ?? q.to ?? q.date ?? nowInZone(timezone).date;
  const to = q.to ?? from;
  // [local midnight of the first day, local midnight after the last day) in the organisation's time zone, whatever the server's.
  const rows = await repo.findCollections(actor.organization_id, cashierId, branch_id, startOfDayInZone(from, timezone), startOfDayInZone(addDays(to, 1), timezone));

  const byMethod = new Map<string, Bucket & { count: number }>();
  const total: Bucket = { received: 0, refunded: 0 };
  const invoices = new Set<string>();
  const byDay = new Map<string, Bucket & { cash: Bucket; count: number }>();
  const present = (r: (typeof rows)[number]) => {
    const recorded = zonedDateTime(r.created_at, timezone);
    const payment_date = isoDate(r.payment_date);
    return {
      id: r.id,
      payment_number: r.payment_number,
      kind: r.kind,
      amount: amount(r.amount),
      payment_method: r.payment_method,
      reference_number: r.reference_number,
      refund_reason: r.refund_reason,
      recorded_at: r.created_at,
      /** `HH:mm` of the recorded instant in the organisation's time zone. */
      recorded_time: fromMinutes(recorded.minutes),
      /** v1.53: the local day it was recorded — the day it counts on. */
      recorded_date: recorded.date,
      payment_date,
      /** The payment date differs from the day it was recorded (rule 37 — it still counts on the recorded day). */
      back_dated: payment_date !== recorded.date,
      invoice: r.invoice,
      patient: { ...personRef(r.patient), patient_number: r.patient.patient_number },
      refund_of: r.refund_of ? { id: r.refund_of.id, payment_number: r.refund_of.payment_number } : null,
    };
  };

  for (const r of rows) {
    const units = toUnits(r.amount.toString());
    const key = r.kind === 'refund' ? 'refunded' : 'received';
    const m = byMethod.get(r.payment_method) ?? { received: 0, refunded: 0, count: 0 };
    m[key] += units;
    m.count += 1;
    byMethod.set(r.payment_method, m);
    total[key] += units;
    if (r.kind !== 'refund') invoices.add(r.invoice_id);
    const day = zonedDateTime(r.created_at, timezone).date;
    const d = byDay.get(day) ?? { received: 0, refunded: 0, cash: { received: 0, refunded: 0 }, count: 0 };
    d[key] += units;
    if (r.payment_method === 'cash') d.cash[key] += units;
    d.count += 1;
    byDay.set(day, d);
  }
  const cash = byMethod.get('cash') ?? { received: 0, refunded: 0, count: 0 };
  const payments = rows.filter((r) => r.kind !== 'refund').map(present);
  const refunds = rows.filter((r) => r.kind === 'refund').map(present);

  return {
    /** The first day (the day itself without a period). */
    date: from,
    from,
    to,
    branch: { id: branch_id, name: branch?.name ?? null, name_ar: branch?.name_ar ?? null },
    cashier: { ...personRef(cashier), employee_number: cashier.employee_number },
    currency,
    by_method: [...byMethod].sort(([a], [b]) => a.localeCompare(b)).map(([method, b]) => ({ method, ...figures(b), count: b.count })),
    /** Cash received less cash refunded — what the drawer should hold from this person's day. */
    cash_to_hand_over: fromUnits(net(cash)),
    /** v1.53: the days with a row, in order — each day's figures and the cash of that day. */
    by_day: [...byDay]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, d]) => ({ date: day, ...figures(d), cash_to_hand_over: fromUnits(net(d.cash)), count: d.count })),
    total_received: fromUnits(total.received),
    total_refunded: fromUnits(total.refunded),
    net: fromUnits(net(total)),
    payment_count: payments.length,
    refund_count: refunds.length,
    /** The invoices this person collected on that day (payment rows, refunds left out). */
    invoice_count: invoices.size,
    payments,
    refunds,
    generated_at: new Date().toISOString(),
  };
};

// ---- a provider's income (US10) -------------------------------------------------------------------------------------

export interface IncomeQuery {
  provider_id?: string;
  from?: string;
  to?: string;
}

const emptyIncome = (providers: Parameters<typeof personRef>[0][], from: string, to: string, currency: string | null) => ({
  provider: null,
  providers: providers.map(personRef),
  from,
  to,
  currency,
  billed: zero(),
  collected: zero(),
  by_day: [],
  by_service: [],
  credit_notes: zero(),
  net_billed: zero(),
});

const monthStart = (day: string) => `${day.slice(0, 8)}01`;

/**
 * `GET /billing/provider-income`: billed (invoices by issue date) and collected (payments less refunds by payment date). 050 (MVP
 * v1.48): Income Read — a doctor's (a) reads only their own; naming another provider is refused.
 */
export const providerIncome = async (q: IncomeQuery, actor: Actor, scope: Scope) => {
  if (scope === 'self' && q.provider_id && q.provider_id !== actor.id) throw forbidden();
  const org = await repo.organizationTimezone(actor.organization_id);
  const timezone = org?.timezone ?? 'Asia/Riyadh';
  const today = nowInZone(timezone).date;
  const from = q.from ?? monthStart(today);
  const to = q.to ?? today;
  if (from > to) throw fieldError('to', 'validation.invalid_value');

  // A reader of anyone's income who names nobody gets themselves when they are a provider, otherwise the picker's list and zero figures.
  const providers = scope === 'all' ? await repo.findProviders(actor.organization_id) : [];
  const provider_id = scope === 'self' ? actor.id : (q.provider_id ?? providers.find((p) => p.id === actor.id)?.id);
  const provider = provider_id ? await repo.findProvider(provider_id, actor.organization_id) : null;
  if (provider_id && !provider) throw notFound('errors.not_found');
  if (!provider_id || !provider) return emptyIncome(providers, from, to, await invoiceRepo.organizationCurrency(actor.organization_id));

  // The issue instant is narrowed to the organisation's local days after a one-day margin either side.
  const [billedRows, paymentRows, credits, currency] = await Promise.all([
    repo.findBilled(actor.organization_id, provider_id, parseDate(addDays(from, -1)), new Date(parseDate(addDays(to, 2)).getTime())),
    repo.findCollected(actor.organization_id, provider_id, from, to),
    creditNoteRows({ organization_id: actor.organization_id, provider_id, branch_id: null }, { from, to, timezone }),
    invoiceRepo.organizationCurrency(actor.organization_id),
  ]);

  const days = new Map<string, { billed: number; collected: number; credited: number }>();
  const day = (d: string) => {
    const e = days.get(d) ?? { billed: 0, collected: 0, credited: 0 };
    days.set(d, e);
    return e;
  };
  // A consultation line (no service) is grouped by visit category and carries it, so the client names it in its language.
  const services = new Map<string, { description: string; quantity: number; amount: number; visit_category: string | null }>();
  let billed = 0;
  let collected = 0;
  let credited = 0;

  for (const inv of billedRows) {
    const d = dateInZone(inv.issued_at as Date, timezone);
    if (d < from || d > to) continue;
    const cents = toUnits(inv.total.toString());
    billed += cents;
    day(d).billed += cents;
    for (const item of inv.items) {
      const category = item.line_kind === 'consultation' && !item.service_id ? (inv.encounter?.visit_category ?? null) : null;
      const key = category ? `c:${category}` : (item.service_id ?? `d:${item.description}`);
      const s = services.get(key) ?? { description: item.description, quantity: 0, amount: 0, visit_category: category };
      s.quantity += item.quantity;
      s.amount += toUnits(item.total.toString());
      services.set(key, s);
    }
  }
  for (const p of paymentRows) {
    const cents = toUnits(p.amount.toString()) * (p.kind === 'refund' ? -1 : 1);
    collected += cents;
    day(isoDate(p.payment_date)).collected += cents;
  }
  for (const note of credits) {
    const value = toUnits(note.amount);
    credited += value;
    day(note.day).credited += value;
  }

  return {
    provider: personRef(provider),
    /** Who can be chosen: everyone's income is readable with a full grant, a doctor's own only. */
    providers: providers.map(personRef),
    from,
    to,
    currency,
    billed: fromUnits(billed),
    credit_notes: fromUnits(credited),
    net_billed: fromUnits(billed - credited),
    collected: fromUnits(collected),
    by_day: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({
      date, billed: fromUnits(v.billed), credit_notes: fromUnits(v.credited),
      net_billed: fromUnits(v.billed - v.credited), collected: fromUnits(v.collected),
    })),
    by_service: [...services.values()].sort((a, b) => b.amount - a.amount || a.description.localeCompare(b.description)).map((s) => ({ ...s, amount: fromUnits(s.amount) })),
  };
};

// ---- visits to invoice (MVP v1.17 §12 rule 27, revised 2026-10-08) --------------------------------------------------

let billingSince: Date | undefined;

/**
 * The *Not invoiced* cut-off: when this database received the billing migration (Prisma's record), else the migration's own time.
 * Visits completed before it were never meant to be invoiced by the system and are not flagged. Read once per process.
 */
export const billingStartedAt = async (): Promise<Date> => {
  if (!billingSince) billingSince = (await repo.migrationFinishedAt(BILLING_MIGRATION)) ?? BILLING_MIGRATION_FALLBACK;
  return billingSince;
};

export interface VisitsQuery {
  state?: VisitListState;
  reason?: NoChargeReason;
  provider_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

const presentVisit = (state: VisitListState) => (r: repo.VisitRow) => {
  // 052 (MVP v1.50 §12 rule 39): with several live invoices the visit's draft is the one listed (a stale draft is the point).
  const invoice = r.invoices.find((i) => i.status === 'draft') ?? r.invoices[0] ?? null;
  return {
    encounter_id: r.id,
    encounter_number: r.encounter_number,
    encounter_date: isoDate(r.encounter_date),
    // 052: `in_progress` for an open visit whose sent bill waits at the desk.
    encounter_status: r.status,
    completed_at: r.end_time,
    visit_category: r.visit_category,
    patient: { ...personRef(r.patient), patient_number: r.patient.patient_number, status: r.patient.status },
    provider: personRef(r.provider),
    state,
    reason: state === 'stale_draft' ? null : r.no_charge_reason,
    note: state === 'stale_draft' ? null : r.no_charge_note,
    no_charge_by: state === 'no_charge' && r.no_charge_setter ? personRef(r.no_charge_setter) : null,
    no_charge_at: state === 'no_charge' ? r.no_charge_at : null,
    invoice: invoice ? { id: invoice.id, invoice_number: invoice.invoice_number, status: invoice.status, created_at: invoice.created_at, total: amount(invoice.total) } : null,
  };
};

/**
 * `GET /billing/visits-to-invoice` (rule 27, R8): the missed-charge control — completed visits that are *Not invoiced* (the
 * default), *No charge* (by reason) or whose draft was left unissued for more than two days of the organisation's calendar.
 * Organisation-wide like the invoice list; a doctor (Invoices Read `summary`) sees only their own visits.
 */
export const visitsToInvoice = async (q: VisitsQuery, actor: Actor, scope: Scope) => {
  const state = q.state ?? 'not_invoiced';
  const timezone = (await repo.organizationTimezone(actor.organization_id))?.timezone ?? 'Asia/Riyadh';
  const today = nowInZone(timezone).date;
  const filters: repo.VisitListFilters = {
    organization_id: actor.organization_id,
    state,
    completed_since: await billingStartedAt(),
    // Stale: prepared on a local day more than STALE_DRAFT_DAYS before today.
    draft_before: startOfDayInZone(addDays(today, -STALE_DRAFT_DAYS), timezone),
    reason: state === 'no_charge' ? q.reason : undefined,
    provider_id: scope === 'self' ? actor.id : q.provider_id,
    from: q.from ? parseDate(q.from) : undefined,
    to: q.to ? parseDate(q.to) : undefined,
    // 047 (MVP v1.45 §6 rule 35): a work list — the member's branches.
    branch_ids: allowedBranchIds(),
  };
  if (filters.from && filters.to && filters.from > filters.to) throw fieldError('to', 'validation.invalid_value');
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  if (state === 'no_visit') {
    const [rows, total] = await Promise.all([repo.findNoVisit(filters, skip, take), repo.countNoVisit(filters)]);
    const who = new Map((await repo.findUserNames([...new Set(rows.map((r) => r.completed_without_visit_by).filter((id): id is string => !!id))])).map((u) => [u.id, personRef(u)]));
    return {
      state,
      items: rows.map((r) => ({
        state,
        encounter_id: null,
        appointment_id: r.id,
        appointment_number: r.appointment_number,
        appointment_date: isoDate(r.date),
        completed_at: r.check_out_time,
        patient: { ...personRef(r.patient), patient_number: r.patient.patient_number, status: r.patient.status },
        provider: personRef(r.provider),
        reason: r.completed_without_visit_reason,
        completed_by: r.completed_without_visit_by ? (who.get(r.completed_without_visit_by) ?? null) : null,
      })),
      total,
      skip,
      take,
    };
  }
  const [rows, total] = await Promise.all([repo.findVisits(filters, skip, take), repo.countVisits(filters)]);
  return { state, items: rows.map(presentVisit(state)), total, skip, take };
};

export interface ToCollectQuery {
  skip?: number;
  take?: number;
}

/**
 * 060 (MVP v1.60 §12 rule 40): the bills the desk should collect in the active branch, from any day, newest first — `count` and
 * `latest` let the client poll cheaply (badge, pop-up for a row it has not seen). Overdue is applied first, as on every list.
 */
export const toCollect = async (q: ToCollectQuery, actor: Actor) => {
  await markOverdue(actor.organization_id);
  const skip = q.skip ?? 0;
  const take = q.take ?? 5;
  const [rows, count, currency] = await Promise.all([
    repo.findToCollect(actor.organization_id, actor.branch_id, skip, take),
    repo.countToCollect(actor.organization_id, actor.branch_id),
    invoiceRepo.organizationCurrency(actor.organization_id),
  ]);
  const items = rows.map((r) => {
    const doctor = r.financial_provider_source !== null
      ? r.financial_provider
      : r.encounter?.provider ?? r.appointment?.provider ?? r.treatment_plan?.provider ?? null;
    const draft = r.status === 'draft';
    return {
      id: r.id,
      invoice_number: r.invoice_number,
      status: r.status,
      source: r.encounter_id ? 'visit' : r.appointment_id ? 'check_in' : r.treatment_plan_id ? 'plan' : 'other',
      bill_as: r.bill_as,
      draft_sent: draft,
      created_at: r.created_at.toISOString(),
      sent_at: r.updated_at.toISOString(),
      patient: { patient_number: r.patient.patient_number, ...personRef(r.patient) },
      doctor: doctor ? personRef(doctor) : null,
      patient_balance: amount(draft ? r.patient_total : r.patient_balance),
    };
  });
  const newest = rows[0];
  return { items, count, skip, take, currency: currency ?? '', latest: newest ? { id: newest.id, at: newest.updated_at.toISOString() } : null };
};

/** 028: one organisation's overdue sweep runs as that organisation (row-level security). */
export const markOverdue = (organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => markOverdueIn(organization_id));
