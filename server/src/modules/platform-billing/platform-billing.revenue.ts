import { fromHalalas, toHalalas } from '../../shared/subscription-math';
import { csvNumber, toCsv } from '../../shared/csv';
import { platformHeaders, type CsvTranslate } from '../../shared/platform-csv';
import * as repo from './platform-billing.repository';

/**
 * 032 (MVP v1.27 §25 rule B20; research R11): the revenue figures by month from the movement ledger — MRR at each month
 * end (each subscription's latest monthly-recurring amount), ARR, ARPA, the month's flows (new, expansion, contraction,
 * churn, reactivation, net new), logo and revenue churn against the month start, trial conversion — next to what was
 * invoiced in the month (paid VAT-exclusive subtotals, net of credit notes). All sums in integer halalas.
 */
export interface RevenueMonth {
  month: string;
  mrr: string;
  arr: string;
  arpa: string;
  paying: number;
  new: string;
  expansion: string;
  contraction: string;
  churn: string;
  reactivation: string;
  net_new: string;
  logo_churn: number | null;
  revenue_churn: number | null;
  trials_ended: number;
  trials_converted: number;
  trial_conversion: number | null;
  invoiced: string;
}

type Movement = Awaited<ReturnType<typeof repo.movementsUntil>>[number];

const monthStart = (key: string) => new Date(`${key}-01T00:00:00.000Z`);
const nextMonth = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
const keyOf = (at: Date) => at.toISOString().slice(0, 7);
const h = (value: unknown) => toHalalas(String(value));
const ratio = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 10_000) / 10_000 : null);

/** Each subscription's latest movement strictly before `at`: its amount and plan then. */
const snapshot = (movements: Movement[], at: Date) => {
  const latest = new Map<string, { mrr: number; plan_id: string; organization_id: string }>();
  for (const m of movements) {
    if (m.occurred_at >= at) break;
    latest.set(m.subscription_id, { mrr: h(m.mrr_after), plan_id: m.plan_id, organization_id: m.organization_id });
  }
  return latest;
};

const totals = (snap: Map<string, { mrr: number; plan_id: string; organization_id: string }>, plan?: string) => {
  let mrr = 0;
  const paying = new Set<string>();
  for (const s of snap.values()) {
    if (s.mrr <= 0 || (plan && s.plan_id !== plan)) continue;
    mrr += s.mrr;
    paying.add(s.organization_id);
  }
  return { mrr, paying: paying.size };
};

export const defaultRange = (now: Date = new Date()) => {
  const to = keyOf(now);
  const from = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)));
  return { from, to };
};

export const report = async (input: { from?: string; to?: string; plan?: string }, now: Date = new Date()) => {
  const range = { ...defaultRange(now), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v)) } as { from: string; to: string; plan?: string };
  let first = monthStart(range.from);
  let last = monthStart(range.to);
  if (first > last) [first, last] = [last, first];
  // At most 36 months on one screen.
  if ((last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() > 35) first = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - 35, 1));
  const end = nextMonth(last);
  const [movements, invoices, notes, trials] = await Promise.all([
    repo.movementsUntil(end),
    repo.paidInvoicesBetween(first, end),
    repo.creditNotesBetween(first, end),
    repo.trialsEndedBetween(first, end),
  ]);
  const invoicePlan = new Map(invoices.map((i) => [i.id, i.lines[0]?.plan_id ?? null]));

  const months: RevenueMonth[] = [];
  for (let at = first; at < end; at = nextMonth(at)) {
    const after = nextMonth(at);
    const startTotals = totals(snapshot(movements, at), range.plan);
    const endTotals = totals(snapshot(movements, after), range.plan);
    const flows = { new: 0, expansion: 0, contraction: 0, churn: 0, reactivation: 0 };
    const churned = new Set<string>();
    for (const m of movements) {
      if (m.occurred_at < at || m.occurred_at >= after || (range.plan && m.plan_id !== range.plan)) continue;
      flows[m.kind] += Math.abs(h(m.mrr_after) - h(m.mrr_before));
      if (m.kind === 'churn') churned.add(m.organization_id);
    }
    const inMonth = <T extends { [k: string]: unknown }>(rows: T[], field: keyof T) => rows.filter((r) => (r[field] as Date) >= at && (r[field] as Date) < after);
    const paid = inMonth(invoices, 'paid_at').filter((i) => !range.plan || invoicePlan.get(i.id) === range.plan);
    const credited = inMonth(notes, 'created_at').filter((n) => !range.plan || invoicePlan.get(n.invoice_id) === range.plan);
    const invoiced = paid.reduce((sum, i) => sum + h(i.subtotal), 0) - credited.reduce((sum, n) => sum + h(n.subtotal), 0);
    const ended = new Map<string, boolean>();
    for (const t of inMonth(trials, 'created_at')) ended.set(t.organization_id, t.organization.subscriptions.length > 0);
    const converted = [...ended.values()].filter(Boolean).length;
    months.push({
      month: keyOf(at),
      mrr: fromHalalas(endTotals.mrr),
      arr: fromHalalas(endTotals.mrr * 12),
      arpa: fromHalalas(endTotals.paying ? Math.round(endTotals.mrr / endTotals.paying) : 0),
      paying: endTotals.paying,
      new: fromHalalas(flows.new),
      expansion: fromHalalas(flows.expansion),
      contraction: fromHalalas(flows.contraction),
      churn: fromHalalas(flows.churn),
      reactivation: fromHalalas(flows.reactivation),
      net_new: fromHalalas(flows.new + flows.expansion + flows.reactivation - flows.contraction - flows.churn),
      logo_churn: ratio(churned.size, startTotals.paying),
      revenue_churn: ratio(flows.churn, startTotals.mrr),
      trials_ended: ended.size,
      trials_converted: converted,
      trial_conversion: ratio(converted, ended.size),
      invoiced: fromHalalas(invoiced),
    });
  }

  // The latest month's MRR by plan.
  const byPlan = new Map<string, { mrr: number; paying: Set<string> }>();
  for (const s of snapshot(movements, end).values()) {
    if (s.mrr <= 0) continue;
    const row = byPlan.get(s.plan_id) ?? { mrr: 0, paying: new Set<string>() };
    row.mrr += s.mrr;
    row.paying.add(s.organization_id);
    byPlan.set(s.plan_id, row);
  }
  const plans = await repo.plansByIds([...byPlan.keys()]);
  return {
    months,
    by_plan: plans
      .map((plan) => ({ plan, mrr: fromHalalas(byPlan.get(plan.id)!.mrr), paying: byPlan.get(plan.id)!.paying.size }))
      .sort((a, b) => Number(b.mrr) - Number(a.mrr)),
  };
};

const COLUMNS: (keyof RevenueMonth)[] = [
  'month', 'mrr', 'arr', 'arpa', 'paying', 'new', 'expansion', 'contraction', 'churn', 'reactivation', 'net_new', 'logo_churn', 'revenue_churn',
  'trials_ended', 'trials_converted', 'trial_conversion', 'invoiced',
];

/** `GET /revenue/export` — the months as CSV (formula-guarded by toCsv). */
export const exportCsv = async (input: { from?: string; to?: string; plan?: string }, t?: CsvTranslate) => {
  const { months } = await report(input);
  return toCsv(
    // 062 FR-042: the figures are numbers (a negative `net_new` is never taken for a formula); the month stays text
    months.map((m) => Object.fromEntries(COLUMNS.map((c) => [c, m[c] === null ? '' : csvNumber(String(m[c]))]))),
    { headers: platformHeaders(t, 'revenue', COLUMNS), guardFormulas: true }
  );
};
