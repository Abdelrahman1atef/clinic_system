
import { personRef, type PersonRef } from '../../shared/person';
import { bucketOf, buckets, rate, type Bucket, type GroupBy, type Range } from '../../shared/report-periods';
import * as repo from './report.repository';
import type { ServiceGroup } from './report.constants';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 025 US2 (MVP v1.20 §15 *Reporting Amendment* rules 5–7, definitions; research R2, R3): revenue — billed vs collected per
 * day, week or month with the comparison period, by attributed provider and by service, every table reconciling to the
 * cent. Amounts are summed in cents from the repository's decimal strings (never floating point) and answered as
 * 2-decimal strings.
 */

/** The filters of one revenue answer. */
export interface RevenueInput {
  organization_id: string;
  timezone: string;
  /** The clinic's first day of the week (0 Sunday … 6 Saturday): a weekly bucket starts here. */
  week_starts_on: number;
  from: string;
  to: string;
  group_by: GroupBy;
  branch_id: string | null;
  /** The attributed provider (a filter, or the doctor's own scope): insurer figures are left out (rule 5). */
  provider_id: string | null;
}

/** The patient payment methods every *By payment method* table lists, in this order (others follow when they carry money). */
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'] as const;

const cents = (value: string | null | undefined) => toUnits(value ?? '0');

interface Sums {
  billed: number;
  vat: number;
  credit: number;
  received: number;
  refunded: number;
  insurers: number;
}

const emptySums = (): Sums => ({ billed: 0, vat: 0, credit: 0, received: 0, refunded: 0, insurers: 0 });

export interface MoneyFigures {
  billed: string;
  vat: string;
  credit_notes: string;
  net_billed: string;
  collected_patients: string;
  collected_insurers: string | null;
  collected: string;
  collection_ratio: number | null;
}

/** Definitions *Billed* … *Collection ratio*: one set of figures from cents (`withInsurers` false → no insurer figures). */
const figuresOf = (s: Sums, withInsurers: boolean): MoneyFigures => {
  const net = s.billed - s.credit;
  const patients = s.received - s.refunded;
  const collected = patients + (withInsurers ? s.insurers : 0);
  return {
    billed: fromUnits(s.billed),
    vat: fromUnits(s.vat),
    credit_notes: fromUnits(s.credit),
    net_billed: fromUnits(net),
    collected_patients: fromUnits(patients),
    collected_insurers: withInsurers ? fromUnits(s.insurers) : null,
    collected: fromUnits(collected),
    collection_ratio: rate(collected, net),
  };
};

const scopeOf = (input: RevenueInput): repo.MoneyScope => ({ organization_id: input.organization_id, branch_id: input.branch_id, provider_id: input.provider_id });

/** Every money row of a period, by day (insurer payments only without a provider). */
const loadMoney = async (input: RevenueInput, period: Range) => {
  const scope = scopeOf(input);
  const window: repo.Period = { timezone: input.timezone, ...period };
  const [billed, credits, payments, insurers] = await Promise.all([
    repo.billedRows(scope, window),
    repo.creditNoteRows(scope, window),
    repo.paymentRows(scope, window),
    input.provider_id ? Promise.resolve([] as repo.InsurerPaymentRow[]) : repo.insurerPaymentRows(scope, window),
  ]);
  return { billed, credits, payments, insurers };
};

type MoneyRows = Awaited<ReturnType<typeof loadMoney>>;

/** Folds the rows into sums keyed by `keyOf(day)`. */
const sumsBy = (rows: MoneyRows, keyOf: (day: string) => string) => {
  const map = new Map<string, Sums>();
  const at = (day: string) => {
    const key = keyOf(day);
    const sums = map.get(key) ?? emptySums();
    map.set(key, sums);
    return sums;
  };
  for (const r of rows.billed) {
    const s = at(r.day);
    s.billed += cents(r.billed);
    s.vat += cents(r.vat);
  }
  for (const r of rows.credits) at(r.day).credit += cents(r.amount);
  for (const r of rows.payments) at(r.day)[r.kind === 'refund' ? 'refunded' : 'received'] += cents(r.amount);
  for (const r of rows.insurers) at(r.day).insurers += cents(r.amount);
  return map;
};

const totalOf = (rows: MoneyRows) => sumsBy(rows, () => 'total').get('total') ?? emptySums();

/** `by_method`: received, refunded and net per patient payment method, plus the insurance companies (rule 5). */
const byMethod = (rows: MoneyRows, withInsurers: boolean) => {
  const methods = new Map<string, { received: number; refunded: number }>(PAYMENT_METHODS.map((m) => [m, { received: 0, refunded: 0 }]));
  for (const r of rows.payments) {
    const m = methods.get(r.method) ?? { received: 0, refunded: 0 };
    if (r.kind === 'refund') m.refunded += cents(r.amount);
    else m.received += cents(r.amount);
    methods.set(r.method, m);
  }
  const insurers = withInsurers ? rows.insurers.reduce((sum, r) => sum + cents(r.amount), 0) : 0;
  const net = [...methods.values()].reduce((sum, m) => sum + m.received - m.refunded, 0);
  return {
    methods: [...methods].map(([method, m]) => ({ method, received: fromUnits(m.received), refunded: fromUnits(m.refunded), net: fromUnits(m.received - m.refunded) })),
    insurers: withInsurers ? fromUnits(insurers) : null,
    total: fromUnits(net + insurers),
  };
};

/** `GET /reports/revenue` — rule 5: every bucket of the period, the totals, the comparison period, by payment method. */
export const revenueAnswer = async (input: RevenueInput, comparison: Range) => {
  const withInsurers = !input.provider_id;
  const [current, previous] = await Promise.all([loadMoney(input, input), loadMoney(input, comparison)]);
  const byBucket = sumsBy(current, (day) => bucketOf(day, input.group_by, input.week_starts_on));
  const rows = buckets(input.from, input.to, input.group_by, input.week_starts_on).map((bucket: Bucket) => ({
    ...bucket,
    ...figuresOf(byBucket.get(bucket.period) ?? emptySums(), withInsurers),
  }));
  return {
    totals: figuresOf(totalOf(current), withInsurers),
    previous: figuresOf(totalOf(previous), withInsurers),
    rows,
    by_method: byMethod(current, withInsurers),
  };
};

// ---- by doctor (rule 6) ---------------------------------------------------------------------------------------------

interface ProviderSums {
  visits: number;
  billed: number;
  credit: number;
  collected: number;
}

const emptyProvider = (): ProviderSums => ({ visits: 0, billed: 0, credit: 0, collected: 0 });

const providerFigures = (s: ProviderSums) => ({
  billed: fromUnits(s.billed),
  credit_notes: fromUnits(s.credit),
  net_billed: fromUnits(s.billed - s.credit),
  collected_patients: fromUnits(s.collected),
});

/**
 * `GET /reports/revenue/by-doctor` — rule 6: per provider (every active one, and anyone with figures) completed visits,
 * billed, credit notes, net billed, collected from patients and net billed per visit, plus *Not linked to a provider*
 * and *Insurance companies*. With a provider (a filter or the doctor's own scope) only that provider's row and no
 * reconciling rows (decision I12).
 */
export const byDoctorAnswer = async (input: RevenueInput) => {
  const scope = scopeOf(input);
  const window: repo.Period = { timezone: input.timezone, from: input.from, to: input.to };
  const [money, visits] = await Promise.all([loadMoney(input, input), repo.completedVisitRows(scope, window)]);

  const byProvider = new Map<string | null, ProviderSums>();
  const at = (id: string | null) => {
    const s = byProvider.get(id) ?? emptyProvider();
    byProvider.set(id, s);
    return s;
  };
  for (const r of money.billed) at(r.provider_id).billed += cents(r.billed);
  for (const r of money.credits) at(r.provider_id).credit += cents(r.amount);
  for (const r of money.payments) at(r.provider_id).collected += (r.kind === 'refund' ? -1 : 1) * cents(r.amount);
  for (const r of visits) at(r.provider_id).visits += r.visits;

  const withFigures = [...byProvider.keys()].filter((id): id is string => id !== null);
  const people = await repo.findProviders(input.organization_id, input.provider_id ? [input.provider_id] : withFigures);
  const listed = input.provider_id ? people.filter((p) => p.id === input.provider_id) : people;

  const rows = listed
    .map((person) => {
      const s = byProvider.get(person.id) ?? emptyProvider();
      const net = s.billed - s.credit;
      return {
        provider: { ...personRef(person), is_active: person.status === 'active' } as PersonRef & { is_active: boolean },
        visits: s.visits,
        ...providerFigures(s),
        per_visit: s.visits > 0 ? fromUnits(Math.round(net / s.visits)) : null,
        net,
      };
    })
    .sort((a, b) => b.net - a.net || a.provider.name.localeCompare(b.provider.name) || a.provider.id.localeCompare(b.provider.id))
    .map(({ net: _net, ...row }) => row);

  const total = emptyProvider();
  for (const person of listed) {
    const s = byProvider.get(person.id);
    if (s) {
      total.visits += s.visits;
      total.billed += s.billed;
      total.credit += s.credit;
      total.collected += s.collected;
    }
  }
  const reconciling = !input.provider_id;
  const notLinked = byProvider.get(null) ?? emptyProvider();
  const insurers = reconciling ? money.insurers.reduce((sum, r) => sum + cents(r.amount), 0) : 0;
  if (reconciling) {
    total.billed += notLinked.billed;
    total.credit += notLinked.credit;
    total.collected += notLinked.collected;
  }
  return {
    rows,
    not_linked: reconciling ? providerFigures(notLinked) : null,
    insurers: reconciling ? { collected: fromUnits(insurers) } : null,
    totals: { visits: total.visits, ...providerFigures(total), collected: fromUnits(total.collected + insurers) },
  };
};

// ---- by service (rule 7) --------------------------------------------------------------------------------------------

type Named = { id: string; name: string; name_ar: string | null };

/** What a table row is: a service, a category, a consultation by visit category, or a line's description. */
type RowLabel =
  | { key: string; kind: 'service'; service: Named; category: Named | null }
  | { key: string; kind: 'category'; category: Named | null }
  | { key: string; kind: 'consultation'; visit_category: string }
  | { key: string; kind: 'description'; description: string };

export type ServiceRow = RowLabel & { quantity: number; amount: number };

const categoryOf = (r: repo.LineRow): Named | null =>
  r.category_id ? { id: r.category_id, name: r.category_name ?? '', name_ar: r.category_name_ar } : null;

/** One line row as the table row it belongs to (per service, or per category with `group=category`). */
const rowFor = (r: repo.LineRow, group: ServiceGroup): RowLabel => {
  if (r.service_id) {
    if (group === 'category') {
      const category = categoryOf(r);
      return { key: `category:${category?.id ?? 'none'}`, kind: 'category', category };
    }
    return { key: `svc:${r.service_id}`, kind: 'service', service: { id: r.service_id, name: r.service_name ?? '', name_ar: r.service_name_ar }, category: categoryOf(r) };
  }
  if (r.visit_category) return { key: `cat:${r.visit_category}`, kind: 'consultation', visit_category: r.visit_category };
  const description = r.description ?? '';
  return { key: `desc:${description}`, kind: 'description', description };
};

const labelOf = (row: ServiceRow) =>
  row.kind === 'service' ? row.service.name : row.kind === 'category' ? (row.category?.name ?? '') : row.kind === 'consultation' ? row.visit_category : row.description;

/**
 * `GET /reports/revenue/by-service` — rule 7: quantity and amount (patient + insurer shares, before VAT and invoice
 * discounts) per service or category, consultations by visit category, other lines by description, largest first, with
 * the signed reconciling rows so that `subtotal + invoice_discounts + vat + credit_notes = net_billed` exactly.
 */
export const byServiceAnswer = async (input: RevenueInput, group: ServiceGroup) => {
  const scope = scopeOf(input);
  const window: repo.Period = { timezone: input.timezone, from: input.from, to: input.to };
  const [lines, billed, credits] = await Promise.all([repo.lineRows(scope, window), repo.billedRows(scope, window), repo.creditNoteRows(scope, window)]);

  const rows = new Map<string, ServiceRow>();
  for (const line of lines) {
    const base = rowFor(line, group);
    const row = rows.get(base.key) ?? ({ ...base, quantity: 0, amount: 0 } as ServiceRow);
    row.quantity += line.quantity;
    row.amount += cents(line.amount);
    rows.set(base.key, row);
  }
  const subtotal = [...rows.values()].reduce((sum, r) => sum + r.amount, 0);
  const total = billed.reduce((sum, r) => sum + cents(r.billed), 0);
  const vat = billed.reduce((sum, r) => sum + cents(r.vat), 0);
  const credit = credits.reduce((sum, r) => sum + cents(r.amount), 0);
  // Σ shares − (Σ total − Σ tax) is exactly the invoice-level discounts given (applied to patient shares, rule 15).
  const discounts = subtotal - (total - vat);

  return {
    group,
    rows: [...rows.values()]
      .sort((a, b) => b.amount - a.amount || labelOf(a).localeCompare(labelOf(b)) || a.key.localeCompare(b.key))
      .map((row) => ({ ...row, amount: fromUnits(row.amount), share: rate(row.amount, subtotal) })),
    subtotal: fromUnits(subtotal),
    invoice_discounts: fromUnits(-discounts),
    vat: fromUnits(vat),
    credit_notes: fromUnits(-credit),
    net_billed: fromUnits(total - credit),
  };
};
