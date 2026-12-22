import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { REMINDED_STATUSES, REMINDER_TRIGGERS } from './report.constants';

/**
 * 025 (MVP v1.20 §15 *Reporting Amendment*; research R1, R2): every query of the reports. Aggregates go through
 * `prisma.$queryRaw` tagged templates only (every value bound — never `$queryRawUnsafe`, never string-built SQL),
 * grouped by the organisation's local day; the period, scope and assembly rules live in the service and the
 * per-report files, which never touch Prisma.
 */

/**
 * The organisation's time zone (every "today" and every day boundary), its first day of the week (every weekly bucket —
 * owner decision 2026-12-22) and its currency (every amount).
 */
export const findOrganization = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { id: true, timezone: true, currency: true, week_starts_on: true } });

/** A branch of the organisation (rule 12 — any branch, active or not; another organisation's is not found). */
export const findBranch = (id: string, organization_id: string) =>
  prisma.branch.findFirst({ where: { id, organization_id }, select: { id: true, name: true, name_ar: true } });

/** A user of the organisation named as `provider_id` (an inactive provider still has their past figures). */
export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { ...PERSON_SELECT, status: true, is_provider: true } });

/** Rule 6: the organisation's active providers and every user named in `ids` (a provider with figures, active or not). */
export const findProviders = (organization_id: string, ids: string[]) =>
  prisma.user.findMany({
    where: { organization_id, OR: [{ is_provider: true, status: 'active' }, { id: { in: ids } }] },
    select: { ...PERSON_SELECT, status: true },
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }],
  });

// ---- shared fragments ------------------------------------------------------------------------------------------------

/** Definition *Billed invoice*: never a draft or a cancelled invoice. */
const BILLED_STATUSES = ['issued', 'partially_paid', 'paid', 'overdue', 'refunded'];
/** Definition *Patient outstanding*: the invoices a patient still owes on. */
const OPEN_STATUSES = ['issued', 'partially_paid', 'overdue'];

const list = (values: readonly string[]) => Prisma.join(values.map((v) => Prisma.sql`${v}`));

/** The organisation's local day of a `timestamp(3)` column (Prisma stores instants as UTC, research R2). */
const localDay = (column: Prisma.Sql, timezone: string) => Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date`;

/**
 * An instant column on a local day of the period: a one-day margin either side keeps the index on the raw column
 * usable (no zone is more than 14 hours from UTC), the local day decides.
 */
const instantIn = (column: Prisma.Sql, period: Period) =>
  Prisma.sql`${column} >= (${period.from}::date - 1)::timestamp AND ${column} < (${period.to}::date + 2)::timestamp
    AND ${localDay(column, period.timezone)} BETWEEN ${period.from}::date AND ${period.to}::date`;

/** Immutable snapshots for classified invoices; legacy source-NULL rows retain the historic parent precedence. */
const ATTRIBUTED = Prisma.sql`CASE WHEN i.financial_provider_source IS NOT NULL THEN i.financial_provider_id ELSE COALESCE(e.provider_id, tp.provider_id, ap.provider_id) END`;
const ATTRIBUTION_JOINS = Prisma.sql`LEFT JOIN encounters e ON e.id = i.encounter_id LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id LEFT JOIN appointments ap ON ap.id = i.appointment_id`;

/** The invoice filters every money query shares: the organisation, the branch (rule 12) and the attributed provider. */
const invoiceScope = (scope: MoneyScope) => Prisma.sql`i.organization_id = ${scope.organization_id}::uuid
  ${scope.branch_id ? Prisma.sql`AND i.branch_id = ${scope.branch_id}::uuid` : Prisma.empty}
  ${scope.provider_id ? Prisma.sql`AND ${ATTRIBUTED} = ${scope.provider_id}::uuid` : Prisma.empty}`;

export interface Period {
  timezone: string;
  /** `YYYY-MM-DD`, both ends included. */
  from: string;
  to: string;
}

/** Whose money: the organisation, optionally one branch's invoices and one attributed provider. */
export interface MoneyScope {
  organization_id: string;
  branch_id: string | null;
  provider_id: string | null;
}

interface HistoricalRefundRow {
  invoice_id: string;
  invoice_number: string | null;
  refund_id: string;
  refund_number: string;
  branch_id: string;
  refund_date: string;
  amount: string;
  finding: 'reopened_debt' | 'inconclusive';
  patient_balance_before: string | null;
  patient_balance_after: string | null;
  current_outstanding: string;
}

/** 066: only unclassified legacy refunds. A tie or missing receipt makes event ordering inconclusive. */
export const historicalRefunds = async (
  organizationId: string, branches: readonly string[] | undefined, period: Period, skip: number, take: number,
) => {
  const scopedBranches = branches === undefined ? Prisma.empty : branches.length
    ? Prisma.sql`AND i.branch_id::text IN (${list(branches)})`
    : Prisma.sql`AND false`;
  const [result] = await prisma.$queryRaw<{ items: HistoricalRefundRow[]; total: number }[]>`
    WITH legacy AS (
      SELECT i.id AS invoice_id, i.invoice_number, i.branch_id, p.id AS refund_id, p.payment_number AS refund_number,
             p.created_at AS recorded_at, ${localDay(Prisma.sql`p.created_at`, period.timezone)}::text AS refund_date,
             p.amount, GREATEST(i.patient_balance, 0) AS current_outstanding,
             i.patient_total - COALESCE(history.net, 0) AS balance_before,
             (i.issued_at IS NULL OR i.issued_at > p.created_at OR receipt.id IS NULL OR COALESCE(history.tied, false)) AS uncertain
      FROM payments p
      JOIN invoices i ON i.id = p.invoice_id AND i.organization_id = p.organization_id
      LEFT JOIN payments receipt ON receipt.id = p.refund_of_payment_id AND receipt.invoice_id = i.id
        AND receipt.organization_id = p.organization_id AND receipt.kind = 'payment'
        AND receipt.status = 'completed' AND receipt.created_at < p.created_at
      LEFT JOIN LATERAL (
        SELECT sum(value) FILTER (WHERE happened_at < p.created_at) AS net,
               bool_or(happened_at = p.created_at) AS tied
        FROM (
          SELECT q.created_at AS happened_at, CASE WHEN q.kind = 'refund' THEN -q.amount ELSE q.amount END AS value
          FROM payments q
          WHERE q.invoice_id = i.id AND q.organization_id = i.organization_id AND q.id <> p.id
            AND q.status = 'completed' AND q.created_at <= p.created_at
          UNION ALL
          SELECT n.created_at, n.patient_amount FROM credit_notes n
          WHERE n.invoice_id = i.id AND n.organization_id = i.organization_id AND n.created_at <= p.created_at
          UNION ALL
          SELECT a.created_at, a.amount FROM patient_credit_applications a
          WHERE a.target_invoice_id = i.id AND a.organization_id = i.organization_id AND a.created_at <= p.created_at
          UNION ALL
          SELECT a.created_at, -a.amount FROM patient_credit_applications a
          WHERE a.source_invoice_id = i.id AND a.organization_id = i.organization_id AND a.created_at <= p.created_at
        ) events
      ) history ON true
      WHERE p.organization_id = ${organizationId}::uuid AND p.kind = 'refund' AND p.status = 'completed'
        AND p.refund_kind IS NULL AND ${instantIn(Prisma.sql`p.created_at`, period)}
        ${scopedBranches}
    ), findings AS (
      SELECT invoice_id, invoice_number, branch_id, refund_id, refund_number, refund_date, recorded_at,
             amount::text, current_outstanding::text,
             CASE WHEN uncertain THEN 'inconclusive' ELSE 'reopened_debt' END AS finding,
             CASE WHEN NOT uncertain THEN balance_before::text END AS patient_balance_before,
             CASE WHEN NOT uncertain THEN (balance_before + amount)::text END AS patient_balance_after
      FROM legacy
      WHERE uncertain OR balance_before + amount > GREATEST(balance_before, 0)
    ), page AS (
      SELECT invoice_id, invoice_number, branch_id, refund_id, refund_number, refund_date, recorded_at, amount,
             current_outstanding, finding, patient_balance_before, patient_balance_after
      FROM findings ORDER BY recorded_at DESC, refund_id DESC OFFSET ${skip} LIMIT ${take}
    )
    SELECT (SELECT count(*)::int FROM findings) AS total,
           COALESCE(jsonb_agg(to_jsonb(page) - 'recorded_at' ORDER BY recorded_at DESC, refund_id DESC), '[]'::jsonb) AS items
    FROM page
  `;
  return result ?? { items: [], total: 0 };
};

// ---- money (rules 1, 5, 6, 7) ---------------------------------------------------------------------------------------

export interface BilledRow {
  day: string;
  provider_id: string | null;
  billed: string;
  vat: string;
}

/** Billed invoices by the local day of issue and attributed provider: Σ `total` (VAT included) and Σ `tax_amount`. */
export const billedRows = (scope: MoneyScope, period: Period) =>
  prisma.$queryRaw<BilledRow[]>`
    SELECT ${localDay(Prisma.sql`i.issued_at`, period.timezone)}::text AS day, ${ATTRIBUTED} AS provider_id,
           sum(i.total)::text AS billed, sum(i.tax_amount)::text AS vat
    FROM invoices i ${ATTRIBUTION_JOINS}
    WHERE ${invoiceScope(scope)} AND i.status::text IN (${list(BILLED_STATUSES)}) AND i.issued_at IS NOT NULL
      AND ${instantIn(Prisma.sql`i.issued_at`, period)}
    GROUP BY 1, 2`;

export interface CreditRow {
  day: string;
  provider_id: string | null;
  amount: string;
}

/**
 * Credit notes by the local day they were written and their invoice's attributed provider. A credit note's patient and
 * insurer amounts already include their tax (`patient_tax` / `insurer_tax` are the tax parts inside them — decision I10).
 */
export const creditNoteRows = (scope: MoneyScope, period: Period) =>
  prisma.$queryRaw<CreditRow[]>`
    SELECT ${localDay(Prisma.sql`c.created_at`, period.timezone)}::text AS day, ${ATTRIBUTED} AS provider_id,
           sum(c.patient_amount + c.insurer_amount)::text AS amount
    FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id ${ATTRIBUTION_JOINS}
    WHERE c.organization_id = ${scope.organization_id}::uuid AND ${invoiceScope(scope)}
      AND ${instantIn(Prisma.sql`c.created_at`, period)}
    GROUP BY 1, 2`;

export interface PaymentRow {
  day: string;
  provider_id: string | null;
  kind: 'payment' | 'refund';
  method: string;
  amount: string;
}

/** Patient payments and refunds by payment date, kind, method and their invoice's attributed provider. */
export const paymentRows = (scope: MoneyScope, period: Pick<Period, 'from' | 'to'>) =>
  prisma.$queryRaw<PaymentRow[]>`
    SELECT p.payment_date::text AS day, ${ATTRIBUTED} AS provider_id, p.kind::text AS kind, p.payment_method::text AS method,
           sum(p.amount)::text AS amount
    FROM payments p JOIN invoices i ON i.id = p.invoice_id ${ATTRIBUTION_JOINS}
    WHERE p.organization_id = ${scope.organization_id}::uuid AND ${invoiceScope(scope)}
      AND p.payment_date BETWEEN ${period.from}::date AND ${period.to}::date
    GROUP BY 1, 2, 3, 4`;

export interface InsurerPaymentRow {
  day: string;
  amount: string;
}

/** Insurer payments by payment date (whole, allocated or not — §21 Reporting #6), of a branch when given. */
export const insurerPaymentRows = (scope: Pick<MoneyScope, 'organization_id' | 'branch_id'>, period: Pick<Period, 'from' | 'to'>) =>
  prisma.$queryRaw<InsurerPaymentRow[]>`
    SELECT ip.payment_date::text AS day, sum(ip.amount)::text AS amount
    FROM insurer_payments ip
    WHERE ip.organization_id = ${scope.organization_id}::uuid
      AND ip.reversed_at IS NULL
      ${scope.branch_id ? Prisma.sql`AND ip.branch_id = ${scope.branch_id}::uuid` : Prisma.empty}
      AND ip.payment_date BETWEEN ${period.from}::date AND ${period.to}::date
    GROUP BY 1`;

export interface VisitCountRow {
  provider_id: string;
  visits: number;
}

/** Rule 6: completed encounters per provider by `encounter_date` (the branch's when given). */
export const completedVisitRows = (scope: MoneyScope, period: Pick<Period, 'from' | 'to'>) =>
  prisma.$queryRaw<VisitCountRow[]>`
    SELECT e.provider_id, count(*)::int AS visits
    FROM encounters e JOIN branches b ON b.id = e.branch_id
    WHERE b.organization_id = ${scope.organization_id}::uuid AND e.status::text = 'completed'
      ${scope.branch_id ? Prisma.sql`AND e.branch_id = ${scope.branch_id}::uuid` : Prisma.empty}
      ${scope.provider_id ? Prisma.sql`AND e.provider_id = ${scope.provider_id}::uuid` : Prisma.empty}
      AND e.encounter_date BETWEEN ${period.from}::date AND ${period.to}::date
    GROUP BY 1`;

export interface LineRow {
  service_id: string | null;
  service_name: string | null;
  service_name_ar: string | null;
  category_id: string | null;
  category_name: string | null;
  category_name_ar: string | null;
  visit_category: string | null;
  description: string | null;
  quantity: number;
  amount: string;
}

/**
 * Rule 7: the lines of the period's billed invoices — per service (its current names and category), consultation lines
 * without a service by their visit's category, any other line without a service by its description — with Σ quantity
 * and Σ (patient share + insurer share), before VAT and invoice-level discounts.
 */
export const lineRows = (scope: MoneyScope, period: Period) =>
  prisma.$queryRaw<LineRow[]>`
    SELECT it.service_id, s.name AS service_name, s.name_ar AS service_name_ar,
           sc.id AS category_id, sc.name AS category_name, sc.name_ar AS category_name_ar,
           CASE WHEN it.service_id IS NULL AND it.line_kind::text = 'consultation' THEN e.visit_category::text END AS visit_category,
           CASE WHEN it.service_id IS NULL AND NOT (it.line_kind::text = 'consultation' AND e.visit_category IS NOT NULL) THEN it.description END AS description,
           sum(it.quantity)::int AS quantity, sum(it.patient_share + it.insurer_share)::text AS amount
    FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id ${ATTRIBUTION_JOINS}
    LEFT JOIN services s ON s.id = it.service_id
    LEFT JOIN service_categories sc ON sc.id = s.category_id
    WHERE ${invoiceScope(scope)} AND i.status::text IN (${list(BILLED_STATUSES)}) AND i.issued_at IS NOT NULL
      AND ${instantIn(Prisma.sql`i.issued_at`, period)}
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8`;

export interface OutstandingRow {
  outstanding: string;
  overdue: string;
}

/** Definition *Patient outstanding* and *Overdue*: positive patient balances of open invoices (credits due never netted). */
export const outstandingOf = async (scope: MoneyScope, today: string): Promise<OutstandingRow> => {
  const rows = await prisma.$queryRaw<OutstandingRow[]>`
    SELECT COALESCE(sum(i.patient_balance) FILTER (WHERE i.patient_balance > 0), 0)::text AS outstanding,
           COALESCE(sum(i.patient_balance) FILTER (WHERE i.patient_balance > 0 AND i.due_date < ${today}::date), 0)::text AS overdue
    FROM invoices i ${ATTRIBUTION_JOINS}
    WHERE ${invoiceScope(scope)} AND i.status::text IN (${list(OPEN_STATUSES)})`;
  return rows[0] ?? { outstanding: '0', overdue: '0' };
};

/** Definition *Insurers owe*: Σ positive insurer balances of billed invoices (an insurer credit due left out). */
export const insurersOweOf = async (scope: Pick<MoneyScope, 'organization_id' | 'branch_id'>): Promise<string> => {
  const rows = await prisma.$queryRaw<{ owed: string }[]>`
    SELECT COALESCE(sum(i.insurer_balance), 0)::text AS owed
    FROM invoices i
    WHERE i.organization_id = ${scope.organization_id}::uuid
      ${scope.branch_id ? Prisma.sql`AND i.branch_id = ${scope.branch_id}::uuid` : Prisma.empty}
      AND i.status::text IN (${list(BILLED_STATUSES)}) AND i.insurer_balance > 0`;
  return rows[0]?.owed ?? '0';
};

// ---- outstanding (rule 11) ------------------------------------------------------------------------------------------

/** The organisation and, optionally, one branch (rule 12). */
export type BranchScope = Pick<MoneyScope, 'organization_id' | 'branch_id'>;

/** `AND <column> = <branch>` when a branch is given. */
const onBranch = (column: Prisma.Sql, branch_id: string | null) => (branch_id ? Prisma.sql`AND ${column} = ${branch_id}::uuid` : Prisma.empty);

/** Definition *Patient outstanding*: the open invoices of the scope with a positive patient balance. */
const owing = (scope: BranchScope) => Prisma.sql`i.organization_id = ${scope.organization_id}::uuid ${onBranch(Prisma.sql`i.branch_id`, scope.branch_id)}
  AND i.status::text IN (${list(OPEN_STATUSES)}) AND i.patient_balance > 0`;

/** Each owing patient's outstanding (the sum over their open invoices). */
const owedCte = (scope: BranchScope) => Prisma.sql`owed AS (
  SELECT i.patient_id, count(*)::int AS invoices, sum(i.patient_balance) AS outstanding, min(i.due_date) AS oldest_due_date
  FROM invoices i WHERE ${owing(scope)}
  GROUP BY i.patient_id)`;

export interface OwedPatientRow {
  patient_id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  phone: string;
  invoices: number;
  outstanding: string;
  oldest_due_date: string | null;
  last_payment_date: string | null;
  credit_due: string;
}

/**
 * Rule 11: one page of the patients owing at least `min` (a 2-decimal string) — largest outstanding first, then the
 * oldest due date, then the patient number — with their open invoices, oldest due date, latest payment (a refund is no
 * payment) and the credit due on their billed invoices (never netted, §21 Reporting #8), all within the scope.
 */
export const owedPatients = (scope: BranchScope, min: string, page: { skip: number; take: number }) =>
  prisma.$queryRaw<OwedPatientRow[]>`
    WITH ${owedCte(scope)}
    SELECT p.id AS patient_id, p.patient_number, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.phone,
           o.invoices, o.outstanding::text AS outstanding, o.oldest_due_date::text AS oldest_due_date,
           (SELECT max(pay.payment_date) FROM payments pay JOIN invoices pi ON pi.id = pay.invoice_id
             WHERE pay.patient_id = o.patient_id AND pay.kind::text = 'payment' AND pi.organization_id = ${scope.organization_id}::uuid
               ${onBranch(Prisma.sql`pi.branch_id`, scope.branch_id)})::text AS last_payment_date,
           (SELECT COALESCE(sum(-ci.patient_balance), 0) FROM invoices ci
             WHERE ci.patient_id = o.patient_id AND ci.organization_id = ${scope.organization_id}::uuid
               ${onBranch(Prisma.sql`ci.branch_id`, scope.branch_id)}
               AND ci.status::text IN (${list(BILLED_STATUSES)}) AND ci.patient_balance < 0)::text AS credit_due
    FROM owed o JOIN patients p ON p.id = o.patient_id
    WHERE o.outstanding >= ${min}::numeric
    ORDER BY o.outstanding DESC, o.oldest_due_date ASC NULLS LAST, p.patient_number ASC, p.id ASC
    OFFSET ${page.skip}::int LIMIT ${page.take}::int`;

export interface OwedDueRow {
  patient_id: string | null;
  due_date: string | null;
  amount: string;
}

/** The open patient balances of these patients by due date (each patient's age buckets). */
export const owedByDueDate = (scope: BranchScope, patient_ids: string[]) =>
  prisma.$queryRaw<OwedDueRow[]>`
    SELECT i.patient_id, i.due_date::text AS due_date, sum(i.patient_balance)::text AS amount
    FROM invoices i
    WHERE ${owing(scope)} AND i.patient_id IN (${Prisma.join(patient_ids.map((id) => Prisma.sql`${id}::uuid`))})
    GROUP BY 1, 2`;

/** The open patient balances of every patient owing at least `min`, by due date (the totals row's age buckets). */
export const owedListedByDueDate = (scope: BranchScope, min: string) =>
  prisma.$queryRaw<OwedDueRow[]>`
    WITH ${owedCte(scope)}
    SELECT NULL::uuid AS patient_id, i.due_date::text AS due_date, sum(i.patient_balance)::text AS amount
    FROM invoices i JOIN owed o ON o.patient_id = i.patient_id
    WHERE ${owing(scope)} AND o.outstanding >= ${min}::numeric
    GROUP BY 2`;

export interface OwedSummaryRow {
  patients: number;
  outstanding: string;
  below_patients: number;
  below_amount: string;
}

/** Rule 11 totals: the patients owing at least `min` and their sum; those owing less (left out of the list). */
export const owedSummary = async (scope: BranchScope, min: string): Promise<OwedSummaryRow> => {
  const rows = await prisma.$queryRaw<OwedSummaryRow[]>`
    WITH ${owedCte(scope)}
    SELECT count(*) FILTER (WHERE o.outstanding >= ${min}::numeric)::int AS patients,
           COALESCE(sum(o.outstanding) FILTER (WHERE o.outstanding >= ${min}::numeric), 0)::text AS outstanding,
           count(*) FILTER (WHERE o.outstanding < ${min}::numeric)::int AS below_patients,
           COALESCE(sum(o.outstanding) FILTER (WHERE o.outstanding < ${min}::numeric), 0)::text AS below_amount
    FROM owed o`;
  return rows[0] ?? { patients: 0, outstanding: '0', below_patients: 0, below_amount: '0' };
};

/** Definition *Credit due*: billed invoices with a negative patient balance — the patients and the sum (as positive). */
export const creditDueOf = async (scope: BranchScope): Promise<{ patients: number; amount: string }> => {
  const rows = await prisma.$queryRaw<{ patients: number; amount: string }[]>`
    SELECT count(DISTINCT i.patient_id)::int AS patients, COALESCE(sum(-i.patient_balance), 0)::text AS amount
    FROM invoices i
    WHERE i.organization_id = ${scope.organization_id}::uuid ${onBranch(Prisma.sql`i.branch_id`, scope.branch_id)}
      AND i.status::text IN (${list(BILLED_STATUSES)}) AND i.patient_balance < 0`;
  return rows[0] ?? { patients: 0, amount: '0' };
};

// ---- appointments and no-shows (rules 8, 9) -------------------------------------------------------------------------

/** Whose practice: the organisation, optionally one branch and one provider (rule 12; the doctor's own scope, R14). */
export type PracticeScope = MoneyScope;

/**
 * Appointments of the scope: the organisation through the appointment's branch (the appointment's own
 * `organization_id` is not set on older rows — decision I15), the branch and the provider when given.
 */
const appointmentScope = (scope: PracticeScope) => Prisma.sql`b.organization_id = ${scope.organization_id}::uuid
  ${onBranch(Prisma.sql`a.branch_id`, scope.branch_id)}
  ${scope.provider_id ? Prisma.sql`AND a.provider_id = ${scope.provider_id}::uuid` : Prisma.empty}`;

export interface AppointmentCountRow {
  day: string;
  provider_id: string;
  status: string;
  /** Definition *Reschedule move*: cancelled and named in another appointment's `rescheduled_from`. */
  is_move: boolean;
  /** Definition *Reminded appointment* (always `false` when reminders are not asked for). */
  reminded: boolean;
  count: number;
}

/**
 * Rule 8: the period's appointments counted by day, provider, status, reschedule move and — when `reminders` — whether a
 * 24-hour or 2-hour reminder related to it reached `sent`, `delivered` or `read` (023 `messages`). The settled / not
 * closed rules and the buckets are applied by the caller (`shared/report-periods.ts`).
 */
export const appointmentCountRows = (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>, reminders: boolean) =>
  prisma.$queryRaw<AppointmentCountRow[]>`
    SELECT x.day, x.provider_id, x.status, x.is_move, x.reminded, count(*)::int AS count
    FROM (
      SELECT a.date::text AS day, a.provider_id, a.status::text AS status,
             (a.status::text = 'cancelled' AND EXISTS (SELECT 1 FROM appointments n WHERE n.rescheduled_from = a.id)) AS is_move,
             ${reminders
               ? Prisma.sql`EXISTS (SELECT 1 FROM messages m WHERE m.related_entity_type::text = 'appointment' AND m.related_entity_id = a.id
                   AND m.trigger::text IN (${list(REMINDER_TRIGGERS)}) AND m.status::text IN (${list(REMINDED_STATUSES)}))`
               : Prisma.sql`false`} AS reminded
      FROM appointments a JOIN branches b ON b.id = a.branch_id
      WHERE ${appointmentScope(scope)} AND a.date BETWEEN ${period.from}::date AND ${period.to}::date
    ) x
    GROUP BY 1, 2, 3, 4, 5`;

/** The period's `no_show` appointments of the scope (the list's filter). */
const noShowsIn = (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>) =>
  Prisma.sql`${appointmentScope(scope)} AND a.status::text = 'no_show' AND a.date BETWEEN ${period.from}::date AND ${period.to}::date`;

export interface NoShowRow {
  id: string;
  appointment_number: string;
  date: string;
  start_time: string;
  patient_id: string;
  patient_number: string;
  patient_first_name: string;
  patient_last_name: string;
  patient_first_name_ar: string | null;
  patient_last_name_ar: string | null;
  phone: string;
  no_show_count: number;
  provider_id: string;
  provider_first_name: string;
  provider_last_name: string;
  provider_first_name_ar: string | null;
  provider_last_name_ar: string | null;
  rebooked_id: string | null;
  rebooked_number: string | null;
  rebooked_date: string | null;
  rebooked_status: string | null;
}

/**
 * Rule 9: one page of the period's no-shows, newest first (date, then time), with the patient (and their total
 * no-shows), the provider and the latest appointment that rebooked it (`rebooked_from`, 021 rule 17).
 */
export const noShowRows = (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>, page: { skip: number; take: number }) =>
  prisma.$queryRaw<NoShowRow[]>`
    SELECT a.id, a.appointment_number, a.date::text AS date, a.start_time,
           p.id AS patient_id, p.patient_number, p.first_name AS patient_first_name, p.last_name AS patient_last_name,
           p.first_name_ar AS patient_first_name_ar, p.last_name_ar AS patient_last_name_ar, p.phone, p.no_show_count,
           u.id AS provider_id, u.first_name AS provider_first_name, u.last_name AS provider_last_name,
           u.first_name_ar AS provider_first_name_ar, u.last_name_ar AS provider_last_name_ar,
           r.id AS rebooked_id, r.appointment_number AS rebooked_number, r.date::text AS rebooked_date, r.status::text AS rebooked_status
    FROM appointments a JOIN branches b ON b.id = a.branch_id
    JOIN patients p ON p.id = a.patient_id
    JOIN users u ON u.id = a.provider_id
    LEFT JOIN LATERAL (
      SELECT n.id, n.appointment_number, n.date, n.status FROM appointments n WHERE n.rebooked_from = a.id ORDER BY n.created_at DESC, n.id DESC LIMIT 1
    ) r ON true
    WHERE ${noShowsIn(scope, period)}
    ORDER BY a.date DESC, a.start_time DESC, a.appointment_number DESC, a.id DESC
    OFFSET ${page.skip}::int LIMIT ${page.take}::int`;

/** Rule 9: how many no-shows the period has (the list's `total`). */
export const countNoShows = async (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>): Promise<number> => {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM appointments a JOIN branches b ON b.id = a.branch_id WHERE ${noShowsIn(scope, period)}`;
  return rows[0]?.count ?? 0;
};

export interface RepeatNoShowRow {
  patient_id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  phone: string;
  no_show_count: number;
  last_no_show_date: string;
}

/**
 * Rule 9 / §21 Appointment #4: the patients with a no-show in the period (of the scope) whose total `no_show_count` is at
 * least `threshold` — highest count first, then the latest no-show of the period, then the patient number — at most
 * `limit` of them.
 */
export const repeatNoShowRows = (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>, threshold: number, limit: number) =>
  prisma.$queryRaw<RepeatNoShowRow[]>`
    SELECT p.id AS patient_id, p.patient_number, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.phone, p.no_show_count,
           max(a.date)::text AS last_no_show_date
    FROM appointments a JOIN branches b ON b.id = a.branch_id JOIN patients p ON p.id = a.patient_id
    WHERE ${noShowsIn(scope, period)} AND p.no_show_count >= ${threshold}::int
    GROUP BY p.id
    ORDER BY p.no_show_count DESC, max(a.date) DESC, p.patient_number ASC, p.id ASC
    LIMIT ${limit}::int`;

// ---- patients (rule 10) ---------------------------------------------------------------------------------------------

/** Completed visits of the scope: the organisation through the visit's branch (decision I15), the branch, the provider. */
const visitScope = (scope: PracticeScope) => Prisma.sql`b.organization_id = ${scope.organization_id}::uuid AND e.status::text = 'completed'
  ${onBranch(Prisma.sql`e.branch_id`, scope.branch_id)}
  ${scope.provider_id ? Prisma.sql`AND e.provider_id = ${scope.provider_id}::uuid` : Prisma.empty}`;

export interface SeenRow {
  patient_id: string;
  day: string;
  /** The patient's first completed visit anywhere in the organisation (any branch, any provider). */
  first_date: string;
}

/**
 * Definitions *Patient seen* and *New patient*: every (patient, day) with a completed visit of the scope in the period,
 * with the day of the patient's first completed visit in the whole organisation — *new* is never decided per branch or
 * provider (§21 Reporting #10). The distinct counts per period and bucket are made by the caller.
 *
 * The first visit is looked up per row (`LATERAL`, the `encounters (patient_id, …)` indexes): two CTEs joined to each
 * other carry no statistics, so the planner took them for one row each and ran a 40-million-comparison nested loop on a
 * year of 17 000 visits (35 s; this form 0.3 s — decision I36).
 *
 * 026 (D22, FR-051): an imported patient's `first_date` is forced to a date no report period reaches, so their first
 * visit after go-live is always *returning*, never *new* — they were already the clinic's patient.
 */
export const seenRows = (scope: PracticeScope, period: Pick<Period, 'from' | 'to'>) =>
  prisma.$queryRaw<SeenRow[]>`
    SELECT s.patient_id, s.day::text AS day, (CASE WHEN p.import_id IS NOT NULL THEN '0001-01-01'::date ELSE f.first_date END)::text AS first_date
    FROM (
      SELECT DISTINCT e.patient_id, e.encounter_date AS day
      FROM encounters e JOIN branches b ON b.id = e.branch_id
      WHERE ${visitScope(scope)} AND e.encounter_date BETWEEN ${period.from}::date AND ${period.to}::date
    ) s
    JOIN patients p ON p.id = s.patient_id
    CROSS JOIN LATERAL (
      SELECT min(fe.encounter_date) AS first_date
      FROM encounters fe JOIN branches fb ON fb.id = fe.branch_id
      WHERE fe.patient_id = s.patient_id AND fe.status::text = 'completed' AND fb.organization_id = ${scope.organization_id}::uuid
    ) f`;

export interface RegistrationRow {
  /** The referral source, `null` when none was recorded. */
  source: string | null;
  count: number;
  /** How many of them have a completed visit by now. */
  converted: number;
}

/**
 * Definition *Registration*: patients whose `registration_date` falls on a local day of the period — of the branch when
 * given, an inactive patient included (the registration happened) — by referral source, with how many have had a
 * completed visit since. With a provider (the doctor's own scope, R14) only those booked with them in the period.
 */
export const registrationRows = (scope: PracticeScope, period: Period) =>
  prisma.$queryRaw<RegistrationRow[]>`
    SELECT p.referral_source::text AS source, count(*)::int AS count,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM encounters e WHERE e.patient_id = p.id AND e.status::text = 'completed'))::int AS converted
    FROM patients p JOIN branches b ON b.id = p.branch_id
    WHERE b.organization_id = ${scope.organization_id}::uuid ${onBranch(Prisma.sql`p.branch_id`, scope.branch_id)}
      AND ${instantIn(Prisma.sql`p.registration_date`, period)}
      -- 026 (D22, FR-051): an imported patient was already the clinic's patient — never a new registration.
      AND p.import_id IS NULL
      ${scope.provider_id
        ? Prisma.sql`AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.provider_id = ${scope.provider_id}::uuid
            AND a.date BETWEEN ${period.from}::date AND ${period.to}::date)`
        : Prisma.empty}
    GROUP BY 1`;

export interface ImportedRow {
  day: string;
  count: number;
}

/**
 * 026 (D22, FR-051, US5): patients counted as *Imported* instead of registered — by the local day their import was
 * applied, within the organisation (and branch, when scoped).
 */
export const importedRows = (scope: PracticeScope, period: Period) =>
  prisma.$queryRaw<ImportedRow[]>`
    SELECT ${localDay(Prisma.sql`pi.applied_at`, period.timezone)}::text AS day, count(*)::int AS count
    FROM patients p
    JOIN patient_imports pi ON pi.id = p.import_id
    JOIN branches b ON b.id = p.branch_id
    WHERE b.organization_id = ${scope.organization_id}::uuid ${onBranch(Prisma.sql`p.branch_id`, scope.branch_id)}
      AND pi.applied_at IS NOT NULL AND ${instantIn(Prisma.sql`pi.applied_at`, period)}
    GROUP BY 1`;

// ---- the day's appointments and registrations (rule 1) --------------------------------------------------------------

export interface DayAppointmentRow {
  cancelled: number;
  rescheduled: number;
  upcoming: number;
}

/**
 * Rule 1 over the waiting list's rows (branch, day, provider): cancelled appointments split into reschedule moves
 * (named in another appointment's `rescheduled_from`) and the rest, and those scheduled or confirmed starting in
 * [`fromTime`, `toTime`).
 */
export const dayAppointmentCounts = async (
  branch_id: string,
  date: string,
  provider_id: string | null,
  window: { from: string; to: string }
): Promise<DayAppointmentRow> => {
  const rows = await prisma.$queryRaw<DayAppointmentRow[]>`
    SELECT count(*) FILTER (WHERE a.status::text = 'cancelled' AND NOT moved.is_move)::int AS cancelled,
           count(*) FILTER (WHERE a.status::text = 'cancelled' AND moved.is_move)::int AS rescheduled,
           count(*) FILTER (WHERE a.status::text IN ('scheduled', 'confirmed') AND a.start_time >= ${window.from} AND a.start_time < ${window.to})::int AS upcoming
    FROM appointments a
    CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM appointments n WHERE n.rescheduled_from = a.id) AS is_move) moved
    WHERE a.branch_id = ${branch_id}::uuid AND a.date = ${date}::date
      ${provider_id ? Prisma.sql`AND a.provider_id = ${provider_id}::uuid` : Prisma.empty}`;
  return rows[0] ?? { cancelled: 0, rescheduled: 0, upcoming: 0 };
};

/**
 * Definition *Registration*: patients of the branch registered on the local day; with `provider_id` (the doctor's own
 * day, research R14) only those with an appointment with that provider at the branch that day.
 */
export const registrationsOn = async (branch_id: string, period: Period, provider_id: string | null): Promise<number> => {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM patients p
    WHERE p.branch_id = ${branch_id}::uuid AND ${instantIn(Prisma.sql`p.registration_date`, period)}
      -- 026 (D22, FR-051): the dashboard's *New patients today* excludes imported patients too.
      AND p.import_id IS NULL
      ${provider_id
        ? Prisma.sql`AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.branch_id = ${branch_id}::uuid
            AND a.provider_id = ${provider_id}::uuid AND a.date BETWEEN ${period.from}::date AND ${period.to}::date)`
        : Prisma.empty}`;
  return rows[0]?.count ?? 0;
};
