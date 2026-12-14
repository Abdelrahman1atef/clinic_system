import { fromUnits, toUnits } from '../../shared/currency-context';
import { personRef, type PersonRef } from '../../shared/person';
import { fromMinutes, isoDate, zonedDateTime } from '../../shared/time';
import type { StatementRow } from './invoice.repository';
import type { applicationsFor } from './invoice.settlement.repository';

/**
 * v1.63.11 (MVP §12 rule 45): the account statement by doctor - the patient's issued invoices grouped into numbered tables, one per doctor, each row an invoice by the
 * date and time of the visit it bills. Pure: the rows come from `invoice.repository.findForStatement`, the figures are the invoices' own stored ones (never recomputed) and a
 * doctor's `summary` scope removes every payment, paid figure, credit note and any other doctor's table before anything is returned.
 */
export type StatementScope = 'all' | 'summary';

/** At most this many (the latest) invoices; beyond it the answer is `truncated`. Read at call time so a test can lower it (`STATEMENT_LIMIT`). */
export const statementLimit = (): number => {
  const configured = Number(process.env.STATEMENT_LIMIT);
  return Number.isInteger(configured) && configured > 0 ? configured : 500;
};

const units = (d: { toString(): string }) => toUnits(d.toString());
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Financial attribution is frozen on classified invoices; only pre-snapshot legacy rows use their historic parent precedence. */
const doctorOf = (r: StatementRow): PersonRef | null => {
  const provider = r.financial_provider_source !== null
    ? r.financial_provider
    : r.encounter ? r.encounter.provider : r.treatment_plan ? r.treatment_plan.provider : r.appointment ? r.appointment.provider : null;
  return provider ? personRef(provider) : null;
};

/** The date and time the row is ordered by: the visit's, else the check-in appointment's, else the issue time (a plan or hand-made invoice). */
const whenOf = (r: StatementRow, timezone: string): { date: string; time: string } => {
  if (r.encounter) return localOf(r.encounter.start_time, timezone);
  if (!r.treatment_plan_id && r.appointment) return { date: isoDate(r.appointment.date), time: r.appointment.start_time };
  return localOf(r.issued_at ?? r.created_at, timezone);
};

/** An instant as the clinic's local date and `HH:mm`. */
const localOf = (instant: Date, timeZone: string): { date: string; time: string } => {
  const local = zonedDateTime(instant, timeZone);
  return { date: local.date, time: fromMinutes(local.minutes) };
};

const money = (n: number) => fromUnits(n);

type ApplicationRow = Awaited<ReturnType<typeof applicationsFor>>[number];

/** The movement always shows on the invoice it touches (rule 49 (e)); the other invoice's number only to a reader of its branch. */
export const presentApplication = (row: ApplicationRow, branches?: readonly string[]) => {
  const seen = (branchId: string) => !branches || branches.includes(branchId);
  return {
    id: row.id, amount: money(units(row.amount)), date: isoDate(row.applied_date),
    source: { id: row.source_invoice_id, invoice_number: seen(row.source_branch_id) ? row.source_invoice.invoice_number : null },
    target: { id: row.target_invoice_id, invoice_number: seen(row.target_branch_id) ? row.target_invoice.invoice_number : null },
  };
};

export interface StatementRowOut {
  invoice_id: string;
  invoice_number: string | null;
  status: string;
  date: string;
  time: string;
  /** The visit the invoice bills (reading a visit is clinic-wide, §6 rule 35, so the link works from every branch). */
  visit: { id: string; number: string } | null;
  lines: string[];
  billed: string;
  /** What the patient paid on it (payments minus refunds); absent for a doctor. */
  paid: string | null;
  /** What was credited to the patient; absent for a doctor. */
  credited: string | null;
  owing: string;
  credit_due: string;
  insurer: { billed: string; balance: string };
  payments: Array<{ payment_number: string; kind: string; amount: string; payment_method: string; date: string; time: string; received_by: PersonRef; status: string }>;
  credit_notes: Array<{ id: string; credit_number: string; date: string; amount: string }>;
  credit_applications: Array<ReturnType<typeof presentApplication>>;
  /** Lines with a return request still open (rule 44) - no amount, no reason, no requester. */
  return_requested: string[];
}

export interface StatementTotals {
  billed: string;
  paid: string | null;
  credited: string | null;
  owing: string;
  credit_due: string;
}

export interface StatementTableOut {
  number: number;
  doctor: PersonRef | null;
  rows: StatementRowOut[];
  totals: StatementTotals;
}

const totalsOf = (rows: StatementRowOut[], scope: StatementScope): StatementTotals => ({
  billed: money(sum(rows.map((r) => units(r.billed)))),
  paid: scope === 'all' ? money(sum(rows.map((r) => units(r.paid ?? '0')))) : null,
  credited: scope === 'all' ? money(sum(rows.map((r) => units(r.credited ?? '0')))) : null,
  owing: money(sum(rows.map((r) => units(r.owing)))),
  // never netted against `owing`: the credit owed back to the patient is its own line (rule 20)
  credit_due: money(sum(rows.map((r) => units(r.credit_due)))),
});

/**
 * Builds the tables from the invoices (any order); `timezone` is the clinic's. For the
 * summary scope the caller has already narrowed the rows to the doctor's own invoices; what this adds is that nothing of the money that moved is copied into the answer.
 */
type Ordered = { key: string; tie: number; row: StatementRowOut };
const byWhen = (a: Ordered, b: Ordered): number => a.key.localeCompare(b.key) || a.tie - b.tie || (a.row.invoice_number ?? '').localeCompare(b.row.invoice_number ?? '');

export const buildStatement = (
  rows: StatementRow[], scope: StatementScope, timezone: string, applications: ApplicationRow[] = [], branches?: readonly string[],
) => {
  const all = scope === 'all';
  const creditMovements = new Map<string, Array<ReturnType<typeof presentApplication>>>();
  for (const movement of applications) {
    const data = presentApplication(movement, branches);
    for (const invoiceId of [data.source.id, data.target.id]) {
      const items = creditMovements.get(invoiceId) ?? [];
      items.push(data);
      creditMovements.set(invoiceId, items);
    }
  }
  const built = rows.map((r) => {
    const when = whenOf(r, timezone);
    const balance = units(r.patient_balance);
    const requested = new Set(r.return_requests.map((q) => q.invoice_item_id));
    const row: StatementRowOut = {
      invoice_id: r.id,
      invoice_number: r.invoice_number,
      status: r.status,
      date: when.date,
      time: when.time,
      visit: r.encounter ? { id: r.encounter.id, number: r.encounter.encounter_number } : null,
      lines: r.items.map((i) => i.description),
      billed: money(units(r.patient_total)),
      paid: all ? money(units(r.patient_paid)) : null,
      credited: all ? money(units(r.credit_patient)) : null,
      owing: money(Math.max(balance, 0)),
      credit_due: money(Math.max(-balance, 0)),
      insurer: { billed: money(units(r.insurer_total)), balance: money(units(r.insurer_balance)) },
      payments: all
        ? r.payments.map((p) => {
            const at = localOf(p.created_at, timezone);
            return {
              payment_number: p.payment_number,
              kind: p.kind,
              amount: money(units(p.amount)),
              payment_method: p.payment_method,
              date: isoDate(p.payment_date),
              time: at.time,
              received_by: personRef(p.receiver),
              status: p.status,
            };
          })
        : [],
      credit_notes: all ? r.credit_notes.map((c) => ({ id: c.id, credit_number: c.credit_number, date: localOf(c.created_at, timezone).date, amount: money(units(c.patient_amount)) })) : [],
      credit_applications: all ? creditMovements.get(r.id) ?? [] : [],
      return_requested: all ? r.items.filter((i) => requested.has(i.id)).map((i) => i.description) : [],
    };
    // the clock minute orders the rows; the instant itself (when the row has one) breaks a tie inside the same minute
    const instant = r.encounter ? r.encounter.start_time : !r.treatment_plan_id && r.appointment ? null : (r.issued_at ?? r.created_at);
    return { row, doctor: doctorOf(r), key: `${when.date}T${when.time}`, tie: instant ? instant.getTime() : 0 };
  });

  // one table per doctor; the invoices of no doctor close the statement
  const groups = new Map<string, { doctor: PersonRef | null; items: typeof built }>();
  for (const b of built) {
    const id = b.doctor?.id ?? 'none';
    const group = groups.get(id) ?? { doctor: b.doctor, items: [] };
    group.items.push(b);
    groups.set(id, group);
  }
  const ordered = [...groups.values()]
    .map((g) => ({ ...g, items: [...g.items].sort(byWhen) }))
    .sort((a, b) => {
      if (!a.doctor !== !b.doctor) return a.doctor ? -1 : 1;
      return byWhen(a.items[0], b.items[0]);
    });
  const tables: StatementTableOut[] = ordered.map((g, i) => ({ number: i + 1, doctor: g.doctor, rows: g.items.map((x) => x.row), totals: totalsOf(g.items.map((x) => x.row), scope) }));
  return { tables, totals: totalsOf(tables.flatMap((t) => t.rows), scope) };
};
