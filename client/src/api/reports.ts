import api from './client';
import { recordReportEvent } from './report-events';
import { fileNameFrom } from './segments';

/**
 * 025 contracts/endpoints.md (MVP v1.20 §15 *Reporting Amendment*): the eight `GET /reports/*` answers and their CSV
 * files. Reports Read; the server narrows each answer by the caller's scope (`all`, `summary` — the doctor's own
 * practice —, `financial` — the money only). Money is a 2-decimal string, rates are 0–1 numbers (4 decimals) or `null`.
 */

export type ReportScope = 'all' | 'summary' | 'financial';

export interface HistoricalRefund {
  invoice_id: string;
  invoice_number: string | null;
  refund_id: string;
  refund_number: string;
  refund_date: string;
  amount: string;
  finding: 'reopened_debt' | 'inconclusive';
  patient_balance_before: string | null;
  patient_balance_after: string | null;
  current_outstanding: string;
}

export const historicalRefunds = async (params: {
  from: string; to: string; branch_id?: string; skip: number; take: number;
}) => (await api.get<{ items: HistoricalRefund[]; total: number; currency: string }>('/reports/historical-refund-debt', { params })).data;
export type GroupBy = 'day' | 'week' | 'month';
export type ServiceGroup = 'service' | 'category';
export type AgeBucket = 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'over_90';
export type AppointmentStatus = 'scheduled' | 'confirmed' | 'awaiting_payment' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
export type VisitCategory = 'new_consultation' | 'follow_up';

export interface Range {
  from: string;
  to: string;
}

export interface ReportFilters extends Range {
  group_by: GroupBy;
  branch_id: string | null;
  provider_id: string | null;
}

/** Every period answer starts with this (contracts *Common query parameters*). */
export interface ReportMeta {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: ReportFilters;
  comparison: Range | null;
}

export interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface ProviderRef extends PersonRef {
  is_active: boolean;
}

export interface NamedRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface PatientRef {
  id: string;
  patient_number: string;
  name: string;
  name_ar: string | null;
  phone: string;
}

/** A row's period: its own start (`period`, a Sunday or the 1st) and its dates clipped to the report's period. */
export interface Bucket extends Range {
  period: string;
}

// ---- GET /reports/dashboard (rule 1) --------------------------------------------------------------------------------

export interface DashboardAnswer {
  date: string;
  branch_id: string;
  generated_at: string;
  scope: ReportScope;
  currency: string;
  /** `null` for `financial`. */
  appointments: {
    total: number;
    /** `null` for a day other than today. */
    upcoming_next_hour: number | null;
    /** 039 (MVP v1.35 §8 rule 22): at the desk, awaiting payment (absent on answers from before 039). */
    awaiting_payment?: number;
    waiting: number;
    in_chair: number;
    completed: number;
    cancelled: number;
    no_show: number;
    rescheduled: number;
    new_consultations: number;
    follow_ups: number;
  } | null;
  /** `null` for `financial`. */
  patients: { new_today: number } | null;
  money: {
    /** `insurers` is `null` for `summary`. */
    revenue_today: { total: string; patients: string; insurers: string | null };
    outstanding: string;
    overdue: string;
    insurers_owe: string | null;
    month_to_date: Range & { net_billed: string; collected: string; collection_ratio: number | null };
  };
}

// ---- GET /reports/revenue (rule 5) ----------------------------------------------------------------------------------

export interface MoneyFigures {
  billed: string;
  vat: string;
  credit_notes: string;
  net_billed: string;
  collected_patients: string;
  /** `null` with a provider filter or for `summary` (insurer payments are not attributed). */
  collected_insurers: string | null;
  collected: string;
  collection_ratio: number | null;
}

export interface RevenueAnswer extends ReportMeta {
  totals: MoneyFigures;
  previous: MoneyFigures | null;
  rows: (Bucket & MoneyFigures)[];
  by_method: {
    methods: { method: string; received: string; refunded: string; net: string }[];
    insurers: string | null;
    total: string;
  };
}

// ---- GET /reports/revenue/by-doctor (rule 6) ------------------------------------------------------------------------

export interface ByDoctorRow {
  provider: ProviderRef;
  visits: number;
  billed: string;
  credit_notes: string;
  net_billed: string;
  collected_patients: string;
  per_visit: string | null;
}

export interface ByDoctorAnswer extends ReportMeta {
  rows: ByDoctorRow[];
  not_linked: { billed: string; credit_notes: string; net_billed: string; collected_patients: string } | null;
  insurers: { collected: string } | null;
  totals: { visits: number; billed: string; credit_notes: string; net_billed: string; collected_patients: string; collected: string };
}

// ---- GET /reports/revenue/by-service (rule 7) -----------------------------------------------------------------------

export interface ByServiceRow {
  key: string;
  kind: 'service' | 'category' | 'consultation' | 'description';
  service?: NamedRef;
  /** `null` for an uncategorised service (or the uncategorised row when grouped by category). */
  category?: NamedRef | null;
  visit_category?: VisitCategory;
  description?: string;
  quantity: number;
  amount: string;
  share: number | null;
}

export interface ByServiceAnswer extends ReportMeta {
  group: ServiceGroup;
  rows: ByServiceRow[];
  subtotal: string;
  /** Signed (≤ 0) so that subtotal + invoice_discounts + vat + credit_notes = net_billed. */
  invoice_discounts: string;
  vat: string;
  credit_notes: string;
  net_billed: string;
}

// ---- GET /reports/appointments (rule 8) -----------------------------------------------------------------------------

export interface AppointmentsAnswer extends ReportMeta {
  by_status: Record<AppointmentStatus, number>;
  total: number;
  rescheduled: number;
  settled: number;
  not_closed: number;
  no_show_rate: number | null;
  cancellation_rate: number | null;
  previous: { total: number; no_show_rate: number | null; cancellation_rate: number | null } | null;
  /** `available: false` (a period before reminders existed) → the figures are `null`. */
  reminders: {
    available: boolean;
    /** The organisation's day reminder figures start on (023's communication migration — §21 Reporting #18). */
    since: string;
    reminded: number | null;
    reminded_no_show_rate: number | null;
    not_reminded: number | null;
    not_reminded_no_show_rate: number | null;
  };
  by_provider: {
    provider: ProviderRef;
    total: number;
    completed: number;
    cancelled: number;
    no_show: number;
    rescheduled: number;
    settled: number;
    no_show_rate: number | null;
    cancellation_rate: number | null;
  }[];
  trend: (Bucket & { total: number; completed: number; cancelled: number; no_show: number })[];
}

// ---- GET /reports/no-shows (rule 9) ---------------------------------------------------------------------------------

export interface NoShowItem {
  appointment: { id: string; appointment_number: string; date: string; start_time: string };
  patient: PatientRef & { no_show_count: number };
  provider: PersonRef;
  rebooked_by: { id: string; appointment_number: string; date: string; status: AppointmentStatus } | null;
}

export interface NoShowsAnswer extends ReportMeta {
  items: NoShowItem[];
  total: number;
  skip: number;
  take: number;
  repeat_patients: { patient: PatientRef; no_show_count: number; last_no_show_date: string }[];
}

// ---- GET /reports/patients (rule 10) --------------------------------------------------------------------------------

export interface PatientsAnswer extends ReportMeta {
  seen: number;
  new: number;
  returning: number;
  registrations: number;
  /** `null` for `summary`. */
  converted: number | null;
  previous: { seen: number; new: number; returning: number; registrations: number } | null;
  trend: (Bucket & { seen: number; new: number; returning: number })[];
  /** `null` for `summary`. */
  acquisition: { source: string; count: number; share: number | null; converted: number }[] | null;
  /** 026 (D22, FR-051): patients brought in by a spreadsheet import — `null` for `summary`. */
  imported: { total: number; rows: { period: string; count: number }[] } | null;
}

// ---- GET /reports/outstanding (rule 11) -----------------------------------------------------------------------------

export type AgeBuckets = Record<AgeBucket, string>;

export interface OutstandingItem {
  patient: PatientRef;
  invoices: number;
  outstanding: string;
  buckets: AgeBuckets;
  oldest_due_date: string | null;
  last_payment_date: string | null;
  credit_due: string;
}

export interface OutstandingAnswer {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: { branch_id: string | null; min_balance: string };
  items: OutstandingItem[];
  total: number;
  skip: number;
  take: number;
  totals: { patients: number; outstanding: string; buckets: AgeBuckets };
  below_minimum: { patients: number; amount: string };
  credit_due: { patients: number; amount: string };
  insurers_owe: string;
}

// ---- requests -------------------------------------------------------------------------------------------------------

/** `fresh: true` recomputes the cached answer (*Refresh*, FR-033). */
interface Fresh {
  fresh?: boolean;
}

export interface PeriodParams extends Fresh {
  from?: string;
  to?: string;
  group_by?: GroupBy;
  branch_id?: string;
  provider_id?: string;
}

export interface PageParams {
  skip?: number;
  take?: number;
}

/** Leaves out empty values and sends `fresh` only when asked for. */
const clean = (params: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(params).filter(([key, value]) => value !== undefined && value !== null && value !== '' && !(key === 'fresh' && !value)));

const get = async <T>(path: string, params: object): Promise<T> => (await api.get<T>(`/reports/${path}`, { params: clean(params) })).data;

export const dashboard = (params: { branch_id?: string; date?: string } & Fresh = {}) => get<DashboardAnswer>('dashboard', params);
export const revenue = (params: PeriodParams = {}) => get<RevenueAnswer>('revenue', params);
export const revenueByDoctor = (params: Omit<PeriodParams, 'group_by'> = {}) => get<ByDoctorAnswer>('revenue/by-doctor', params);
export const revenueByService = (params: Omit<PeriodParams, 'group_by'> & { group?: ServiceGroup } = {}) => get<ByServiceAnswer>('revenue/by-service', params);
export const appointments = (params: PeriodParams = {}) => get<AppointmentsAnswer>('appointments', params);
export const noShows = (params: Omit<PeriodParams, 'group_by'> & PageParams = {}) => get<NoShowsAnswer>('no-shows', params);
export const patients = (params: Omit<PeriodParams, 'provider_id'> = {}) => get<PatientsAnswer>('patients', params);
export const outstanding = (params: { branch_id?: string; min_balance?: string | number } & PageParams & Fresh = {}) =>
  get<OutstandingAnswer>('outstanding', params);

/** The report routes, as `downloadCsv` takes them. */
export type ReportPath = 'revenue' | 'revenue/by-doctor' | 'revenue/by-service' | 'appointments' | 'no-shows' | 'patients' | 'outstanding';

export interface DownloadedFile {
  blob: Blob;
  /** From `Content-Disposition` when the browser may read it, else `<report>-<part>-<from>-<to>.csv`. */
  fileName: string;
}

/**
 * Rule 15: a printed *Reports* tab is recorded first (`POST /report-events` kind `business_report`, audit `print` with the
 * tab and its period; Reports Read with the tab rule of the caller's scope).
 */
export const recordPrint = (input: { report: 'revenue' | 'patients' | 'appointments' | 'outstanding'; from?: string; to?: string }) =>
  recordReportEvent({ kind: 'business_report', format: 'pdf', ...input });

/** Rule 15: one table of a report as a CSV file (the same filters and scope as the screen; audited by the server). */
export const downloadCsv = async (path: ReportPath, params: Record<string, unknown> & { part?: string }): Promise<DownloadedFile> => {
  const query = clean({ ...params, fresh: undefined, format: 'csv' });
  const res = await api.get<Blob>(`/reports/${path}`, { params: query, responseType: 'blob' });
  const fallback = [path.replace('/', '-'), params.part, params.from, params.to].filter(Boolean).join('-');
  const disposition = (res.headers as Record<string, string | undefined> | undefined)?.['content-disposition'];
  return { blob: res.data, fileName: fileNameFrom(disposition, `${fallback}.csv`) };
};

// ---- 079 WP-13 T081-01/T081-02: the composed answer and the depth under a figure -------------------------------------

/** One figure of the composed answer, with the report that owns it, the window it covers and its level (T081-01). */
export interface OverviewFigure {
  value: unknown;
  source: 'revenue' | 'outstanding' | 'appointments' | 'patients';
  /**
   * What the value counts in, declared by the server: clinic money, a number of things, or a 0-1 rate. Format from this, never from the key's name -
   * `registrations` contains "ratio", and a formatter that decided by substring drew 18 registrations as 1800%. Absent from an older server, in which case
   * a number is a count: drawing money as a count loses no digit, while drawing a count as a rate invents one.
   */
  kind?: 'money' | 'count' | 'rate';
  level: 'branch' | 'clinic';
  branch_id: string | null;
  /** `null` for a balance: `outstanding` is true as of now, and labelling it with a period would say it covers one. */
  window: Range | null;
}

export interface OverviewAnswer {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: { from: string; to: string; branch_id: string | null };
  /** A figure the caller may not see is **absent** here - not null, not zero. Render what is there. */
  figures: Record<string, OverviewFigure>;
}

/** One level of a drill: the rows, their total in their own units, and whether they are a page of a longer set (T081-02). */
export interface DrillDepth {
  rows: { key: string; label: string | null; value: number | string | null }[];
  total: number | string | null;
  truncated: boolean;
}

export interface DrillAnswer {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: { from: string; to: string; branch_id: string | null };
  figure: { key: string } & OverviewFigure;
  /** Absent when the report did not give this person that level: a permission is not an empty set. */
  breakdown?: DrillDepth;
  rows?: DrillDepth;
  denominator?: { path: string; value: unknown; from_rows?: number };
}

/**
 * The period is optional on purpose: without it the server resolves the same default every other report uses (the month so far in the clinic's zone).
 * Making it required here would have been a client-side contract that the server does not have - and would push the dashboard into inventing dates.
 */
export interface OverviewParams {
  from?: string;
  to?: string;
  branch_id?: string;
  group_by?: GroupBy;
}

export const overview = async (params: OverviewParams) => (await api.get<OverviewAnswer>('/reports/overview', { params })).data;

/** A figure to its breakdown to its rows. Refused with `figure_has_no_depth` (422) or `figure_not_on_answer` (404) - branch on the code. */
export const overviewDrill = async (params: OverviewParams & { figure: string }) =>
  (await api.get<DrillAnswer>('/reports/overview/drill', { params })).data;
