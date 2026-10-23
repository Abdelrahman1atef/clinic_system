import type * as reportsApi from '../api/reports';
import { personName, type Translate } from '../components/billing/status';
import { bucketLabel, formatNumber, formatPercent } from '../components/reports/format';
import { periodLabel } from '../components/reports/periods';
import { formatMoney } from '../utils/money';
import type { ReportLine } from './builders';

/**
 * 025 US7 (FR-036; MVP v1.20 §15 rule 15; research R9; contracts/ui.md *BusinessReport*): what a printed *Reports* tab
 * holds — the details (period, branch or *All branches*, provider when filtered, when it was generated), the tab's
 * totals and every table of the tab as columns, rows and a totals row — in the reader's language, digits and currency.
 * No charts (the tables are the figures). Pure: kept free of `@react-pdf/renderer`, so it tests without the lazy chunk.
 */

export type PrintableTab = 'revenue' | 'patients' | 'appointments' | 'outstanding';

/** The figures a tab prints — the tab's answers (lists as their first page of {@link PRINT_LIST_ROWS} rows). */
export type BusinessReportInput =
  | { tab: 'revenue'; data: { revenue: reportsApi.RevenueAnswer; byDoctor: reportsApi.ByDoctorAnswer | null; byService: reportsApi.ByServiceAnswer | null } }
  | { tab: 'patients'; data: { patients: reportsApi.PatientsAnswer } }
  | { tab: 'appointments'; data: { appointments: reportsApi.AppointmentsAnswer; noShows: reportsApi.NoShowsAnswer | null } }
  | { tab: 'outstanding'; data: { outstanding: reportsApi.OutstandingAnswer } };

/** A printed list holds at most this many rows (the API's largest page); the CSV holds every row. */
export const PRINT_LIST_ROWS = 100;

/** What the page knows about the filters (names, not ids). */
export interface BusinessReportFilters {
  from: string;
  to: string;
  group_by: reportsApi.GroupBy;
  /** The branch's name, `null` for every branch. */
  branch: string | null;
  /** The provider's name when the report is narrowed to one (a filter, or the doctor's own practice). */
  provider: string | null;
}

/** One table of the PDF: column headers, body rows and an optional (bold) totals row, in reading order. */
export interface ReportTableData {
  key: string;
  title: string;
  columns: string[];
  rows: string[][];
  total?: string[];
  /** Said under the table (e.g. only the first 100 rows are printed). */
  note?: string;
}

export interface BusinessReportSections {
  title: string;
  details: ReportLine[];
  totals: ReportLine[];
  tables: ReportTableData[];
}

interface Ctx {
  t: Translate;
  language: string;
  currency: string;
  groupBy: reportsApi.GroupBy;
}

const money = (ctx: Ctx, amount: string | null | undefined) => (amount === null || amount === undefined ? '—' : formatMoney(amount, ctx.currency, ctx.language));
const count = (ctx: Ctx, value: number | null | undefined) => (value === null || value === undefined ? '—' : formatNumber(value, ctx.language, 0));
const percent = (ctx: Ctx, rate: number | null | undefined) => formatPercent(rate, ctx.language);
const bucket = (ctx: Ctx, row: reportsApi.Bucket) => bucketLabel(row, ctx.groupBy, ctx.language);

/** *Generated 8 Oct 2026, 10:42* in the reader's language. */
const generatedLabel = (iso: string, language: string) =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-arab' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

const firstRowsNote = (ctx: Ctx, shown: number, total: number) =>
  total > shown ? ctx.t('reports.print.first_rows', { count: total, shown: count(ctx, shown), total: count(ctx, total) }) : undefined;

// ---- revenue ----------------------------------------------------------------------------------------------------

const revenueSections = (data: Extract<BusinessReportInput, { tab: 'revenue' }>['data'], ctx: Ctx) => {
  const { t } = ctx;
  const { revenue, byDoctor, byService } = data;
  const totals = revenue.totals;
  const figures = (f: reportsApi.MoneyFigures) => [
    money(ctx, f.billed), money(ctx, f.credit_notes), money(ctx, f.net_billed), money(ctx, f.vat), money(ctx, f.collected_patients),
    money(ctx, f.collected_insurers), money(ctx, f.collected), percent(ctx, f.collection_ratio),
  ];
  const lines: ReportLine[] = [
    { label: t('reports.revenue.billed'), value: money(ctx, totals.billed) },
    { label: t('reports.revenue.credit_notes'), value: money(ctx, totals.credit_notes) },
    { label: t('reports.revenue.net_billed'), value: money(ctx, totals.net_billed) },
    { label: t('reports.revenue.vat'), value: money(ctx, totals.vat) },
    { label: t('reports.revenue.from_patients'), value: money(ctx, totals.collected_patients) },
    ...(totals.collected_insurers !== null ? [{ label: t('reports.revenue.from_insurers'), value: money(ctx, totals.collected_insurers) }] : []),
    { label: t('reports.revenue.collected'), value: money(ctx, totals.collected) },
    { label: t('reports.revenue.collection_ratio'), value: percent(ctx, totals.collection_ratio) },
  ];
  const tables: ReportTableData[] = [
    {
      key: 'periods',
      title: t('reports.revenue.by_period'),
      columns: [
        t('reports.revenue.period'), t('reports.revenue.billed'), t('reports.revenue.credit_notes'), t('reports.revenue.net_billed'), t('reports.revenue.vat'),
        t('reports.revenue.from_patients'), t('reports.revenue.from_insurers'), t('reports.revenue.collected'), t('reports.revenue.ratio'),
      ],
      rows: revenue.rows.map((row) => [bucket(ctx, row), ...figures(row)]),
      total: [t('reports.revenue.total'), ...figures(totals)],
    },
  ];
  if (byDoctor) {
    const rows = byDoctor.rows.map((row) => [
      personName(row.provider, ctx.language) + (row.provider.is_active ? '' : ` (${t('reports.revenue.inactive')})`),
      count(ctx, row.visits), money(ctx, row.billed), money(ctx, row.credit_notes), money(ctx, row.net_billed), money(ctx, row.collected_patients), money(ctx, row.per_visit),
    ]);
    if (byDoctor.not_linked) {
      const n = byDoctor.not_linked;
      rows.push([t('reports.revenue.not_linked'), '—', money(ctx, n.billed), money(ctx, n.credit_notes), money(ctx, n.net_billed), money(ctx, n.collected_patients), '—']);
    }
    if (byDoctor.insurers) rows.push([t('reports.revenue.insurers'), '—', '—', '—', '—', money(ctx, byDoctor.insurers.collected), '—']);
    const tt = byDoctor.totals;
    tables.push({
      key: 'by_doctor',
      title: t('reports.revenue.by_doctor'),
      columns: [
        t('reports.revenue.provider'), t('reports.revenue.visits'), t('reports.revenue.billed'), t('reports.revenue.credit_notes'), t('reports.revenue.net_billed'),
        t('reports.revenue.from_patients'), t('reports.revenue.per_visit'),
      ],
      rows,
      total: [t('reports.revenue.total'), count(ctx, tt.visits), money(ctx, tt.billed), money(ctx, tt.credit_notes), money(ctx, tt.net_billed), money(ctx, tt.collected), '—'],
    });
  }
  if (byService) {
    const named = (ref: reportsApi.NamedRef | null | undefined) => (ref ? personName(ref, ctx.language) : t('reports.revenue.uncategorised'));
    const item = (row: reportsApi.ByServiceRow) => {
      if (row.kind === 'service') return named(row.service);
      if (row.kind === 'category') return named(row.category);
      if (row.kind === 'consultation') return t(`invoice.consultation_line.${row.visit_category}`);
      return row.description ?? '';
    };
    const line = (label: string, amount: string) => [label, '', '', money(ctx, amount), ''];
    tables.push({
      key: 'by_service',
      title: t('reports.revenue.by_service'),
      columns: [t('reports.revenue.item'), t('reports.revenue.category'), t('reports.revenue.quantity'), t('reports.revenue.amount'), t('reports.revenue.share')],
      rows: [
        ...byService.rows.map((row) => [item(row), row.kind === 'service' ? named(row.category) : '—', count(ctx, row.quantity), money(ctx, row.amount), percent(ctx, row.share)]),
        line(t('reports.revenue.subtotal'), byService.subtotal),
        line(t('reports.revenue.invoice_discounts'), byService.invoice_discounts),
        line(t('reports.revenue.vat'), byService.vat),
        line(t('reports.revenue.credit_notes'), byService.credit_notes),
      ],
      total: line(t('reports.revenue.net_billed'), byService.net_billed),
    });
  }
  const methods = revenue.by_method;
  tables.push({
    key: 'methods',
    title: t('reports.revenue.by_method'),
    columns: [t('cashSummary.method'), t('cashSummary.received'), t('cashSummary.refunded'), t('cashSummary.net')],
    rows: [
      ...methods.methods.map((m) => [t(`payment.method.${m.method}`), money(ctx, m.received), money(ctx, m.refunded), money(ctx, m.net)]),
      ...(methods.insurers !== null ? [[t('reports.revenue.insurers'), money(ctx, methods.insurers), '—', money(ctx, methods.insurers)]] : []),
    ],
    total: [t('reports.revenue.total'), '', '', money(ctx, methods.total)],
  });
  return { lines, tables };
};

// ---- patients ---------------------------------------------------------------------------------------------------

const patientsSections = ({ patients }: Extract<BusinessReportInput, { tab: 'patients' }>['data'], ctx: Ctx) => {
  const { t } = ctx;
  const lines: ReportLine[] = [
    { label: t('reports.patients.seen'), value: count(ctx, patients.seen) },
    { label: t('reports.patients.new'), value: count(ctx, patients.new) },
    { label: t('reports.patients.returning'), value: count(ctx, patients.returning) },
    { label: t('reports.patients.registrations'), value: count(ctx, patients.registrations) },
    ...(patients.converted !== null ? [{ label: t('reports.patients.had_first_visit'), value: count(ctx, patients.converted) }] : []),
  ];
  const tables: ReportTableData[] = [
    {
      key: 'seen',
      title: t('reports.patients.trend'),
      columns: [t('reports.patients.period'), t('reports.patients.seen'), t('reports.patients.new'), t('reports.patients.returning')],
      rows: patients.trend.map((row) => [bucket(ctx, row), count(ctx, row.seen), count(ctx, row.new), count(ctx, row.returning)]),
      total: [t('reports.patients.total'), count(ctx, patients.seen), count(ctx, patients.new), count(ctx, patients.returning)],
      note: t('reports.patients.trend_note'),
    },
  ];
  if (patients.acquisition) {
    tables.push({
      key: 'acquisition',
      title: t('reports.patients.acquisition'),
      columns: [t('reports.patients.source'), t('reports.patients.registered'), t('reports.patients.share'), t('reports.patients.had_first_visit')],
      rows: patients.acquisition.map((row) => [t(`reports.sources.${row.source}`), count(ctx, row.count), percent(ctx, row.share), count(ctx, row.converted)]),
      total: [t('reports.patients.total'), count(ctx, patients.registrations), '', count(ctx, patients.converted)],
    });
  }
  return { lines, tables };
};

// ---- appointments -----------------------------------------------------------------------------------------------

// 039 (MVP v1.35 §15): Awaiting payment between Confirmed and Checked-in.
const STATUSES: readonly reportsApi.AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'];

const appointmentsSections = ({ appointments: a, noShows }: Extract<BusinessReportInput, { tab: 'appointments' }>['data'], ctx: Ctx) => {
  const { t } = ctx;
  const lines: ReportLine[] = [
    { label: t('reports.appointments.total'), value: count(ctx, a.total) },
    { label: t('reports.appointments.no_show_rate'), value: percent(ctx, a.no_show_rate) },
    { label: t('reports.appointments.cancellation_rate'), value: percent(ctx, a.cancellation_rate) },
    { label: t('reports.appointments.rescheduled'), value: count(ctx, a.rescheduled) },
    { label: t('reports.appointments.settled'), value: count(ctx, a.settled) },
    { label: t('reports.appointments.not_closed'), value: count(ctx, a.not_closed) },
  ];
  if (a.reminders.available) {
    lines.push(
      { label: t('reports.appointments.with_reminder'), value: `${count(ctx, a.reminders.reminded)} · ${percent(ctx, a.reminders.reminded_no_show_rate)}` },
      { label: t('reports.appointments.without_reminder'), value: `${count(ctx, a.reminders.not_reminded)} · ${percent(ctx, a.reminders.not_reminded_no_show_rate)}` }
    );
  }
  const trendTotals = a.trend.reduce(
    (sum, row) => ({ total: sum.total + row.total, completed: sum.completed + row.completed, cancelled: sum.cancelled + row.cancelled, no_show: sum.no_show + row.no_show }),
    { total: 0, completed: 0, cancelled: 0, no_show: 0 }
  );
  const tables: ReportTableData[] = [
    {
      key: 'trend',
      title: t('reports.appointments.trend'),
      columns: [t('reports.appointments.period'), t('reports.appointments.total'), t('reports.appointments.completed'), t('reports.appointments.cancelled'), t('reports.appointments.no_shows')],
      rows: a.trend.map((row) => [bucket(ctx, row), count(ctx, row.total), count(ctx, row.completed), count(ctx, row.cancelled), count(ctx, row.no_show)]),
      total: [t('reports.appointments.total_row'), count(ctx, trendTotals.total), count(ctx, trendTotals.completed), count(ctx, trendTotals.cancelled), count(ctx, trendTotals.no_show)],
    },
    {
      key: 'status',
      title: t('reports.appointments.by_status'),
      columns: [t('reports.appointments.status'), t('reports.appointments.count')],
      rows: [
        ...STATUSES.map((status) => [t(`appointments.statuses.${status}`), count(ctx, a.by_status[status])]),
        [t('reports.appointments.rescheduled'), count(ctx, a.rescheduled)],
        [t('reports.appointments.settled'), count(ctx, a.settled)],
        [t('reports.appointments.not_closed'), count(ctx, a.not_closed)],
      ],
      total: [t('reports.appointments.total_row'), count(ctx, a.total)],
    },
  ];
  if (a.scope === 'all') {
    tables.push({
      key: 'providers',
      title: t('reports.appointments.by_doctor'),
      columns: [
        t('reports.appointments.provider'), t('reports.appointments.total'), t('reports.appointments.completed'), t('reports.appointments.cancelled'),
        t('reports.appointments.no_shows'), t('reports.appointments.rescheduled'), t('reports.appointments.no_show_rate'), t('reports.appointments.cancellation_rate'),
      ],
      rows: a.by_provider.map((row) => [
        personName(row.provider, ctx.language), count(ctx, row.total), count(ctx, row.completed), count(ctx, row.cancelled), count(ctx, row.no_show),
        count(ctx, row.rescheduled), percent(ctx, row.no_show_rate), percent(ctx, row.cancellation_rate),
      ]),
    });
  }
  if (noShows) {
    tables.push(
      {
        key: 'no_shows',
        title: t('reports.appointments.no_show_list'),
        columns: [
          t('reports.appointments.date'), t('reports.appointments.time'), t('reports.appointments.patient'), t('reports.appointments.phone'),
          t('reports.appointments.provider'), t('reports.appointments.no_show_count'), t('reports.appointments.rebooked'),
        ],
        rows: noShows.items.map((item) => [
          item.appointment.date, item.appointment.start_time, personName(item.patient, ctx.language), item.patient.phone, personName(item.provider, ctx.language),
          count(ctx, item.patient.no_show_count), item.rebooked_by ? `${item.rebooked_by.date} · ${t(`appointments.statuses.${item.rebooked_by.status}`)}` : '—',
        ]),
        note: firstRowsNote(ctx, noShows.items.length, noShows.total),
      },
      {
        key: 'repeat',
        title: t('reports.appointments.repeat'),
        columns: [
          t('reports.appointments.patient_number'), t('reports.appointments.patient'), t('reports.appointments.phone'), t('reports.appointments.no_show_count'),
          t('reports.appointments.last_no_show'),
        ],
        rows: noShows.repeat_patients.map((row) => [row.patient.patient_number, personName(row.patient, ctx.language), row.patient.phone, count(ctx, row.no_show_count), row.last_no_show_date]),
      }
    );
  }
  return { lines, tables };
};

// ---- outstanding ------------------------------------------------------------------------------------------------

const BUCKETS: readonly reportsApi.AgeBucket[] = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'];

const outstandingSections = ({ outstanding: o }: Extract<BusinessReportInput, { tab: 'outstanding' }>['data'], ctx: Ctx) => {
  const { t } = ctx;
  const lines: ReportLine[] = [
    { label: t('reports.outstanding.outstanding'), value: `${money(ctx, o.totals.outstanding)} · ${t('reports.outstanding.patients_count', { count: o.totals.patients, value: count(ctx, o.totals.patients) })}` },
    { label: t('reports.outstanding.over_90'), value: money(ctx, o.totals.buckets.over_90) },
    { label: t('reports.outstanding.credit_due'), value: `${money(ctx, o.credit_due.amount)} · ${t('reports.outstanding.patients_count', { count: o.credit_due.patients, value: count(ctx, o.credit_due.patients) })}` },
    { label: t('reports.outstanding.insurers_owe'), value: money(ctx, o.insurers_owe) },
    { label: t('reports.outstanding.min_balance'), value: money(ctx, o.filters.min_balance) },
  ];
  const tables: ReportTableData[] = [
    {
      key: 'rows',
      title: t('reports.outstanding.list'),
      columns: [
        t('reports.outstanding.patient'), t('reports.outstanding.phone'), t('reports.outstanding.invoices'), t('reports.outstanding.outstanding'),
        ...BUCKETS.map((b) => t(`reports.buckets.${b}`)), t('reports.outstanding.oldest_due'), t('reports.outstanding.last_payment'),
      ],
      rows: o.items.map((item) => [
        `${personName(item.patient, ctx.language)} (${item.patient.patient_number})`, item.patient.phone, count(ctx, item.invoices), money(ctx, item.outstanding),
        ...BUCKETS.map((b) => (Number(item.buckets[b]) === 0 ? '—' : money(ctx, item.buckets[b]))), item.oldest_due_date ?? '—', item.last_payment_date ?? '—',
      ]),
      total: [
        t('reports.outstanding.total'), t('reports.outstanding.patients_count', { count: o.totals.patients, value: count(ctx, o.totals.patients) }), '',
        money(ctx, o.totals.outstanding), ...BUCKETS.map((b) => money(ctx, o.totals.buckets[b])), '', '',
      ],
      note:
        firstRowsNote(ctx, o.items.length, o.total) ??
        (o.below_minimum.patients > 0
          ? t('reports.outstanding.below_minimum', {
              count: o.below_minimum.patients, value: count(ctx, o.below_minimum.patients), min: money(ctx, o.filters.min_balance), amount: money(ctx, o.below_minimum.amount),
            })
          : undefined),
    },
  ];
  return { lines, tables };
};

// ---- the report -------------------------------------------------------------------------------------------------

const primaryOf = (input: BusinessReportInput): { generated_at: string; currency: string } => {
  switch (input.tab) {
    case 'revenue':
      return input.data.revenue;
    case 'patients':
      return input.data.patients;
    case 'appointments':
      return input.data.appointments;
    case 'outstanding':
      return input.data.outstanding;
  }
};

/** The details lines: the period (balances *as of* the day for the outstanding list), branch, provider, generated time. */
const detailLines = (input: BusinessReportInput, filters: BusinessReportFilters, generatedAt: string, t: Translate, language: string): ReportLine[] => {
  const lines: ReportLine[] = [
    input.tab === 'outstanding'
      ? { label: t('reports.print.as_of'), value: generatedLabel(generatedAt, language) }
      : { label: t('reports.print.period'), value: periodLabel(filters.from, filters.to, language) },
    { label: t('reports.print.branch'), value: filters.branch ?? t('reports.filters.all_branches') },
  ];
  if (filters.provider) lines.push({ label: t('reports.print.provider'), value: filters.provider });
  lines.push({ label: t('reports.print.generated'), value: generatedLabel(generatedAt, language) });
  return lines;
};

/** Every section of a printed tab, in the reader's language. */
export const businessReportSections = (input: BusinessReportInput, filters: BusinessReportFilters, t: Translate, language: string): BusinessReportSections => {
  const primary = primaryOf(input);
  const ctx: Ctx = { t, language, currency: primary.currency, groupBy: filters.group_by };
  const body =
    input.tab === 'revenue'
      ? revenueSections(input.data, ctx)
      : input.tab === 'patients'
        ? patientsSections(input.data, ctx)
        : input.tab === 'appointments'
          ? appointmentsSections(input.data, ctx)
          : outstandingSections(input.data, ctx);
  return {
    title: t(`reports.print.titles.${input.tab}`),
    details: detailLines(input, filters, primary.generated_at, t, language),
    totals: body.lines,
    tables: body.tables,
  };
};
