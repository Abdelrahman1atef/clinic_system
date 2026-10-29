import { ReferralSource } from '@prisma/client';
import { NO_SHOW_FLAG_THRESHOLD } from '../appointment/appointment.constants';

/**
 * 025 (MVP v1.20 §15 *Reporting Amendment*; data-model *Constants*, research R1, R5, R7, R8): the reports' fixed
 * values. The period rules (groupings, limits, age buckets) live in `shared/report-periods.ts` and are re-exported.
 */
export { AGE_BUCKETS, GROUP_BY, MAX_DAY_GROUPING_DAYS, MAX_PERIOD_DAYS, type AgeBucket, type GroupBy } from '../../shared/report-periods';

/** The eight `GET /reports/*` answers. */
export const REPORT_KEYS = [
  'dashboard', 'revenue', 'revenue_by_doctor', 'revenue_by_service', 'appointments', 'no_shows', 'patients', 'outstanding',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

/** The *Reports* page tabs that print as a PDF (`POST /report-events` kind `business_report`, rule 15 — recorded there). */
export { PRINTABLE_TABS, type PrintableTab } from '../clinical-exchange/clinical-exchange.constants';

/** `GET /reports/revenue/by-service?group=` (rule 7). */
export const SERVICE_GROUPS = ['service', 'category'] as const;
export type ServiceGroup = (typeof SERVICE_GROUPS)[number];

/** The tables each report downloads as CSV (`part`; the first is the default) — rule 15, contracts/endpoints.md. */
export const CSV_PARTS = {
  revenue: ['periods', 'methods'],
  revenue_by_doctor: ['rows'],
  revenue_by_service: ['rows'],
  appointments: ['status', 'providers', 'trend'],
  no_shows: ['list', 'repeat'],
  patients: ['seen', 'acquisition', 'imported'],
  outstanding: ['rows'],
} as const satisfies Partial<Record<ReportKey, readonly string[]>>;
export type CsvReport = keyof typeof CSV_PARTS;

/** Rule 10: the six referral sources in the enum's order, then patients registered without one. */
export const ACQUISITION_SOURCES = [...(Object.values(ReferralSource) as string[]), 'not_recorded'] as const;

/** Reports Read scopes (§20 (b) `summary`, (c) `financial`; Owner and Admin `all`) — rule 3. */
export const REPORT_SCOPES = ['all', 'summary', 'financial'] as const;
export type ReportScope = (typeof REPORT_SCOPES)[number];

/**
 * Rule 3: which reports each scope may read. `summary` (the doctor's own practice) has no outstanding list and no
 * acquisition part (refused in the service); `financial` (the accountant) has the money only.
 */
export const SCOPE_ALLOWS: Readonly<Record<ReportScope, readonly ReportKey[]>> = {
  all: REPORT_KEYS,
  summary: ['dashboard', 'revenue', 'revenue_by_doctor', 'revenue_by_service', 'appointments', 'no_shows', 'patients'],
  financial: ['dashboard', 'revenue', 'revenue_by_doctor', 'revenue_by_service', 'outstanding'],
};

/** The CSV of a list (no-shows, outstanding) holds every matching row up to this many (more → 422 `reports.too_many_rows`). */
export const CSV_MAX_ROWS = 10_000;

/** The limit the service applies — {@link CSV_MAX_ROWS}; tests lower it to reach it without 10 000 invoices. */
export const csvLimits = { maxRows: CSV_MAX_ROWS };

/** Rule 14: the dashboard for 5 minutes (cleared by writes), the reports for 10 minutes (time only; `fresh` replaces). */
export const DASHBOARD_TTL_SECONDS = 300;
export const REPORT_TTL_SECONDS = 600;

/** Rule 1: *upcoming in the next hour* — scheduled or confirmed appointments starting from now to now + 60 minutes. */
export const UPCOMING_WINDOW_MINUTES = 60;

/** Rule 9 / §21 Appointment #4: *Repeated no-shows* lists patients with this many no-shows or more (at most 50). */
export const REPEAT_NO_SHOW_THRESHOLD = NO_SHOW_FLAG_THRESHOLD;
export const REPEAT_PATIENTS_LIMIT = 50;

/** Rule 11: the default minimum outstanding of a listed patient — one minor unit of the clinic currency (045, §12 rule 36). */
export const DEFAULT_MIN_BALANCE_UNITS = 1;

/** List pages (`skip` / `take`, `pagination()`). */
export const DEFAULT_PAGE_SIZE = 20;

/** Rule 15: CSV downloads (and prints, through `POST /report-events`) are audited under this entity type. */
export const REPORT_ENTITY_TYPE = 'report';

/** Rule 8 / §21 Reporting #18: reminder figures exist from the communication migration (023) onwards. */
export const COMMUNICATION_MIGRATION = '20261008100000_communication';
/** When Prisma's record of that migration cannot be read: the migration's own time (as billing's `BILLING_MIGRATION_FALLBACK`). */
export const COMMUNICATION_MIGRATION_FALLBACK = new Date('2026-10-08T10:00:00.000Z');

/** Rule 8 (definition *Reminded appointment*): the 023 triggers that count as a reminder, and the statuses that reached the patient. */
export const REMINDER_TRIGGERS = ['appointment_reminder_24h', 'appointment_reminder_2h'] as const;
export const REMINDED_STATUSES = ['sent', 'delivered', 'read'] as const;

/** Cache key prefix of the reports (the dashboard's is `shared/cache.ts` `dashboardPrefix`). */
export const REPORT_CACHE_PREFIX = 'rpt';

/**
 * The reports' clock — "now" and, through the organisation's time zone, "today". Tests replace `now` to fix the day
 * (and the *next hour* window); production never changes it.
 */
export const reportClock = { now: (): Date => new Date() };
