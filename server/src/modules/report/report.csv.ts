import { CsvNumber, csvNumber, toCsv } from '../../shared/csv';

import { AGE_BUCKETS } from '../../shared/report-periods';
import type { byDoctorAnswer, byServiceAnswer, revenueAnswer } from './report.revenue';
import { APPOINTMENT_STATUSES, type appointmentsAnswer, type noShowsAnswer } from './report.appointments';
import type { patientsAnswer } from './report.patients';
import type { outstandingAnswer } from './report.outstanding';
import type { CsvReport } from './report.constants';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 025 US7 (MVP v1.20 §15 rule 15; contracts/endpoints.md CSV parts and columns; research R8): one table of a report
 * answer as a CSV file — the contract's columns named in the request language (`reports.csv.*`), statuses, methods,
 * sources and the reconciling rows as labels of that language, the totals row, amounts as plain 2-decimal numbers
 * (`csvNumber`, so a negative reconciling amount is never taken for a formula), rates and shares in percent with two
 * decimals, dates `YYYY-MM-DD`, names in the request language (the Arabic name when the person has one). Written by
 * `shared/csv.ts` with the formula guard (§21 Reporting #17). Pure: the service hands it the answer it already built.
 */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface CsvContext {
  t: Translate;
  language: 'en' | 'ar';
}

type Cell = string | number | CsvNumber | null;
type Row = Record<string, Cell>;

interface Table {
  headers: Record<string, string>;
  rows: Row[];
}

type RevenueData = Awaited<ReturnType<typeof revenueAnswer>>;
type ByDoctorData = Awaited<ReturnType<typeof byDoctorAnswer>>;
type ByServiceData = Awaited<ReturnType<typeof byServiceAnswer>>;
type AppointmentsData = Awaited<ReturnType<typeof appointmentsAnswer>>;
type NoShowsData = Awaited<ReturnType<typeof noShowsAnswer>>;
type PatientsData = Awaited<ReturnType<typeof patientsAnswer>>;
type OutstandingData = Awaited<ReturnType<typeof outstandingAnswer>>;

/** An amount (a 2-decimal string) as a number cell; `null` → empty. */
const amount = (value: string | null | undefined): Cell => (value === null || value === undefined ? null : csvNumber(value));

/** A 0–1 rate as a percentage with two decimals (`0.6163` → `61.63`); `null` (*—*) → empty. */
const percent = (rate: number | null | undefined): Cell => (rate === null || rate === undefined ? null : csvNumber((Math.round(rate * 10_000) / 100).toFixed(2)));

/** A person or a named thing in the request language. */
const nameOf = (ref: { name: string; name_ar: string | null }, ctx: CsvContext) => (ctx.language === 'ar' && ref.name_ar ? ref.name_ar : ref.name);

/** The header row of `reports.csv.<key>` columns. */
const columns = (ctx: CsvContext, keys: readonly string[], labels: Record<string, string> = {}): Record<string, string> =>
  Object.fromEntries(keys.map((key) => [key, labels[key] ?? ctx.t(`reports.csv.${key}`)]));

const totalLabel = (ctx: CsvContext) => ctx.t('reports.rows.total');

// ---- revenue (rule 5) -----------------------------------------------------------------------------------------------

type Figures = RevenueData['totals'];

const figureCells = (f: Figures): Row => ({
  billed: amount(f.billed),
  vat: amount(f.vat),
  credit_notes: amount(f.credit_notes),
  net_billed: amount(f.net_billed),
  collected_patients: amount(f.collected_patients),
  collected_insurers: amount(f.collected_insurers),
  collected: amount(f.collected),
  collection_ratio: percent(f.collection_ratio),
});

const PERIOD_COLUMNS = ['period_start', 'period_end', 'billed', 'vat', 'credit_notes', 'net_billed', 'collected_patients', 'collected_insurers', 'collected', 'collection_ratio'];

/** `periods`: each bucket (its dates within the period) and the total; `methods`: received, refunded, net per method. */
const revenueTable = (data: RevenueData, part: string, ctx: CsvContext): Table => {
  if (part === 'methods') {
    const { by_method } = data;
    const rows: Row[] = by_method.methods.map((m) => ({
      method: ctx.t(`reports.methods.${m.method}`, { defaultValue: m.method }),
      received: amount(m.received),
      refunded: amount(m.refunded),
      net: amount(m.net),
    }));
    if (by_method.insurers !== null) rows.push({ method: ctx.t('reports.rows.insurers'), received: amount(by_method.insurers), refunded: null, net: amount(by_method.insurers) });
    rows.push({ method: totalLabel(ctx), received: null, refunded: null, net: amount(by_method.total) });
    return { headers: columns(ctx, ['method', 'received', 'refunded', 'net']), rows };
  }
  return {
    headers: columns(ctx, PERIOD_COLUMNS),
    rows: [
      ...data.rows.map((row) => ({ period_start: row.from, period_end: row.to, ...figureCells(row) })),
      { period_start: totalLabel(ctx), period_end: null, ...figureCells(data.totals) },
    ],
  };
};

/** `rows`: each provider, *Not linked to a provider*, *Insurance companies* (when present) and the total. */
const byDoctorTable = (data: ByDoctorData, ctx: CsvContext): Table => {
  const rows: Row[] = data.rows.map((row) => ({
    provider: nameOf(row.provider, ctx),
    visits: row.visits,
    billed: amount(row.billed),
    credit_notes: amount(row.credit_notes),
    net_billed: amount(row.net_billed),
    collected_patients: amount(row.collected_patients),
    per_visit: amount(row.per_visit),
  }));
  if (data.not_linked) {
    rows.push({
      provider: ctx.t('reports.rows.not_linked'),
      visits: null,
      billed: amount(data.not_linked.billed),
      credit_notes: amount(data.not_linked.credit_notes),
      net_billed: amount(data.not_linked.net_billed),
      collected_patients: amount(data.not_linked.collected_patients),
      per_visit: null,
    });
  }
  if (data.insurers) rows.push({ provider: ctx.t('reports.rows.insurers'), collected_patients: amount(data.insurers.collected) });
  // The collected column adds up to Collected (the insurers' row included).
  rows.push({
    provider: totalLabel(ctx),
    visits: data.totals.visits,
    billed: amount(data.totals.billed),
    credit_notes: amount(data.totals.credit_notes),
    net_billed: amount(data.totals.net_billed),
    collected_patients: amount(data.totals.collected),
    per_visit: null,
  });
  return { headers: columns(ctx, ['provider', 'visits', 'billed', 'credit_notes', 'net_billed', 'collected_patients', 'per_visit']), rows };
};

/** `rows`: each service (or category, consultation, description), then the signed reconciling rows down to net billed. */
const byServiceTable = (data: ByServiceData, ctx: CsvContext): Table => {
  const uncategorised = ctx.t('reports.rows.uncategorised');
  const item = (row: ByServiceData['rows'][number]): string => {
    if (row.kind === 'service') return nameOf(row.service, ctx);
    if (row.kind === 'category') return row.category ? nameOf(row.category, ctx) : uncategorised;
    if (row.kind === 'consultation') return ctx.t(`reports.visit_categories.${row.visit_category}`, { defaultValue: row.visit_category });
    return row.description;
  };
  const reconciling = (key: string, value: string): Row => ({ item: ctx.t(`reports.rows.${key}`), amount: amount(value) });
  return {
    headers: columns(ctx, ['item', 'category', 'quantity', 'amount', 'share']),
    rows: [
      ...data.rows.map((row) => ({
        item: item(row),
        category: row.kind === 'service' ? (row.category ? nameOf(row.category, ctx) : uncategorised) : null,
        quantity: row.quantity,
        amount: amount(row.amount),
        share: percent(row.share),
      })),
      // 062 FR-043: the services add up to a subtotal before the signed reconciling rows lead down to net billed
      reconciling('subtotal', data.subtotal),
      reconciling('invoice_discounts', data.invoice_discounts),
      reconciling('vat', data.vat),
      reconciling('credit_notes', data.credit_notes),
      reconciling('net_billed', data.net_billed),
    ],
  };
};

// ---- appointments and no-shows (rules 8, 9) -------------------------------------------------------------------------

/** `status`, `providers` or `trend`. */
const appointmentsTable = (data: AppointmentsData, part: string, ctx: CsvContext): Table => {
  if (part === 'providers') {
    return {
      headers: columns(ctx, ['provider', 'total', 'completed', 'cancelled', 'no_shows', 'rescheduled', 'no_show_rate', 'cancellation_rate']),
      rows: data.by_provider.map((row) => ({
        provider: nameOf(row.provider, ctx),
        total: row.total,
        completed: row.completed,
        cancelled: row.cancelled,
        no_shows: row.no_show,
        rescheduled: row.rescheduled,
        no_show_rate: percent(row.no_show_rate),
        cancellation_rate: percent(row.cancellation_rate),
      })),
    };
  }
  if (part === 'trend') {
    return {
      headers: columns(ctx, ['period_start', 'period_end', 'total', 'completed', 'cancelled', 'no_shows']),
      rows: data.trend.map((row) => ({ period_start: row.from, period_end: row.to, total: row.total, completed: row.completed, cancelled: row.cancelled, no_shows: row.no_show })),
    };
  }
  const line = (key: string, count: Cell): Row => ({ status: ctx.t(`reports.rows.${key}`), count });
  return {
    headers: columns(ctx, ['status', 'count']),
    rows: [
      ...APPOINTMENT_STATUSES.map((status) => ({ status: ctx.t(`reports.statuses.${status}`), count: data.by_status[status] })),
      line('rescheduled', data.rescheduled),
      line('total', data.total),
      line('settled', data.settled),
      line('not_closed', data.not_closed),
      line('no_show_rate', percent(data.no_show_rate)),
      line('cancellation_rate', percent(data.cancellation_rate)),
    ],
  };
};

/** `list` (every no-show of the period, newest first) or `repeat` (the patients with 3 or more). */
const noShowsTable = (data: NoShowsData, part: string, ctx: CsvContext): Table => {
  if (part === 'repeat') {
    return {
      headers: columns(ctx, ['patient_number', 'patient', 'phone', 'no_shows', 'last_no_show']),
      rows: data.repeat_patients.map((row) => ({
        patient_number: row.patient.patient_number,
        patient: nameOf(row.patient, ctx),
        phone: row.patient.phone,
        no_shows: row.no_show_count,
        last_no_show: row.last_no_show_date,
      })),
    };
  }
  return {
    headers: columns(ctx, ['date', 'time', 'appointment_number', 'patient', 'phone', 'provider', 'no_show_count', 'rebooked_on']),
    rows: data.items.map((item) => ({
      date: item.appointment.date,
      time: item.appointment.start_time,
      appointment_number: item.appointment.appointment_number,
      patient: nameOf(item.patient, ctx),
      phone: item.patient.phone,
      provider: nameOf(item.provider, ctx),
      no_show_count: item.patient.no_show_count,
      rebooked_on: item.rebooked_by?.date ?? null,
    })),
  };
};

// ---- patients (rule 10) ---------------------------------------------------------------------------------------------

/** `seen` (each bucket and the period's totals — each patient once), `acquisition` (each source and the total) or
 * `imported` (026, D22: each day and the period's total). */
const patientsTable = (data: PatientsData, part: string, ctx: CsvContext): Table => {
  if (part === 'acquisition') {
    const sources = data.acquisition ?? [];
    return {
      headers: columns(ctx, ['source', 'registered', 'share', 'converted']),
      rows: [
        ...sources.map((row) => ({ source: ctx.t(`reports.sources.${row.source}`, { defaultValue: row.source }), registered: row.count, share: percent(row.share), converted: row.converted })),
        { source: totalLabel(ctx), registered: data.registrations, share: null, converted: data.converted },
      ],
    };
  }
  if (part === 'imported') {
    const rows = data.imported?.rows ?? [];
    return {
      headers: columns(ctx, ['period', 'imported']),
      rows: [...rows.map((row) => ({ period: row.period, imported: row.count })), { period: totalLabel(ctx), imported: data.imported?.total ?? 0 }],
    };
  }
  return {
    headers: columns(ctx, ['period_start', 'period_end', 'seen', 'new', 'returning']),
    rows: [
      ...data.trend.map((row) => ({ period_start: row.from, period_end: row.to, seen: row.seen, new: row.new, returning: row.returning })),
      { period_start: totalLabel(ctx), period_end: null, seen: data.seen, new: data.new, returning: data.returning },
    ],
  };
};

// ---- outstanding (rule 11) ------------------------------------------------------------------------------------------

/** `rows`: every patient owing at least the minimum, largest first, and the total row (the buckets of the whole list). */
const outstandingTable = (data: OutstandingData, ctx: CsvContext): Table => {
  const bucketLabels = Object.fromEntries(AGE_BUCKETS.map((bucket) => [bucket, ctx.t(`reports.buckets.${bucket}`)]));
  const headers = columns(
    ctx,
    ['patient_number', 'patient', 'phone', 'invoices', 'outstanding', ...AGE_BUCKETS, 'oldest_due_date', 'last_payment', 'credit_due'],
    bucketLabels
  );
  const bucketCells = (buckets: Record<string, string>) => Object.fromEntries(AGE_BUCKETS.map((bucket) => [bucket, amount(buckets[bucket])]));
  const rows: Row[] = data.items.map((item) => ({
    patient_number: item.patient.patient_number,
    patient: nameOf(item.patient, ctx),
    phone: item.patient.phone,
    invoices: item.invoices,
    outstanding: amount(item.outstanding),
    ...bucketCells(item.buckets),
    oldest_due_date: item.oldest_due_date,
    last_payment: item.last_payment_date,
    credit_due: amount(item.credit_due),
  }));
  rows.push({
    patient_number: totalLabel(ctx),
    invoices: data.items.reduce((sum, item) => sum + item.invoices, 0),
    outstanding: amount(data.totals.outstanding),
    ...bucketCells(data.totals.buckets),
    credit_due: amount(fromUnits(data.items.reduce((sum, item) => sum + toUnits(item.credit_due), 0))),
  });
  return { headers, rows };
};

// ---- the file -------------------------------------------------------------------------------------------------------

/** The table `part` of a report answer (the parts are validated against `CSV_PARTS` before the answer is built). */
export const csvTable = (report: CsvReport, part: string, data: unknown, ctx: CsvContext): Table => {
  switch (report) {
    case 'revenue':
      return revenueTable(data as RevenueData, part, ctx);
    case 'revenue_by_doctor':
      return byDoctorTable(data as ByDoctorData, ctx);
    case 'revenue_by_service':
      return byServiceTable(data as ByServiceData, ctx);
    case 'appointments':
      return appointmentsTable(data as AppointmentsData, part, ctx);
    case 'no_shows':
      return noShowsTable(data as NoShowsData, part, ctx);
    case 'patients':
      return patientsTable(data as PatientsData, part, ctx);
    case 'outstanding':
      return outstandingTable(data as OutstandingData, ctx);
  }
};

/** The CSV file of one table: UTF-8 with a byte-order mark, CRLF, the formula guard on text cells. */
export const buildCsv = (report: CsvReport, part: string, data: unknown, ctx: CsvContext): Buffer => {
  const { headers, rows } = csvTable(report, part, data, ctx);
  return toCsv(rows, { headers, guardFormulas: true });
};
