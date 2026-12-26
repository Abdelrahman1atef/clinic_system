import { AppError, forbidden, notFound } from '../../shared/errors';

import { dashboardPrefix, remember, reportKey } from '../../shared/cache';
import { DEFAULT_WEEK_STARTS_ON, dateInZone } from '../../shared/time';
import { comparisonPeriod, defaultGrouping, validatePeriod, type GroupBy, type Range } from '../../shared/report-periods';
import * as auditService from '../audit/audit.service';
import * as repo from './report.repository';
import { buildDashboard } from './report.dashboard';
import { byDoctorAnswer, byServiceAnswer, revenueAnswer, type RevenueInput } from './report.revenue';
import { outstandingAnswer } from './report.outstanding';
import { appointmentsAnswer, noShowsAnswer, type PracticeInput } from './report.appointments';
import { patientsAnswer } from './report.patients';
import { overviewAnswer } from './report.composition';
import { drillAnswer } from './report.drill';
import { buildCsv } from './report.csv';
import {
  CSV_PARTS, DASHBOARD_TTL_SECONDS, DEFAULT_MIN_BALANCE_UNITS, DEFAULT_PAGE_SIZE, REPORT_ENTITY_TYPE, REPORT_TTL_SECONDS, SCOPE_ALLOWS,
  csvLimits, reportClock, type CsvReport, type ReportKey, type ReportScope, type ServiceGroup,
} from './report.constants';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 025 (MVP v1.20 §15 *Reporting Amendment*; research R1, R5, R7, R8): the shared behaviour of every `/reports` route —
 * the caller's scope (refused early, before anything is computed), the period and branch filters (defaults from the
 * organisation's today in its time zone), the cache and the export audit. Each report family assembles its answer in
 * its own file (`report.dashboard.ts`, `report.revenue.ts`, …) from `report.repository.ts` rows.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** The request's translator (CSV headers and labels are in the requester's language). */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What a report handler needs from the request besides its query: the translator and language (CSV) and the audit metadata. */
export interface RequestIo {
  t: Translate;
  /** The request language (`Accept-Language`): CSV names are the Arabic ones in Arabic when a person has one. */
  language: 'en' | 'ar';
  meta: RequestMeta;
}

/** A report route's validated query (`report.validator.ts`; each route accepts its own subset). */
export interface ReportQuery {
  from?: string;
  to?: string;
  group_by?: GroupBy;
  branch_id?: string;
  provider_id?: string;
  fresh?: boolean;
  format?: 'csv';
  part?: string;
  group?: ServiceGroup;
  min_balance?: number;
  date?: string;
  skip?: number;
  take?: number;
  /** The overview figure a drill is asked for, by the key it carries on the composed answer (T081-02). */
  figure?: string;
}

/** The organisation's clock: time zone, currency, the instant the request is answered and its local day. */
export interface OrganizationContext {
  timezone: string;
  /** The clinic's first day of the week (0 Sunday … 6 Saturday) — a weekly report's buckets start here. */
  week_starts_on: number;
  currency: string;
  now: Date;
  today: string;
}

/** The filters a period report runs with (and echoes in `ReportMeta.filters`). */
export interface ReportFilters {
  from: string;
  to: string;
  group_by: GroupBy;
  branch_id: string | null;
  provider_id: string | null;
}

export interface ResolvedReport {
  context: OrganizationContext;
  filters: ReportFilters;
}

/** What a route answers: the JSON answer, or a CSV file (`format=csv`). */
export type ReportOutput = { kind: 'json'; data: unknown } | { kind: 'csv'; buffer: Buffer; fileName: string };

/** `ReportMeta` without `generated_at` (added by {@link cached} when the figures are worked out). */
export interface ReportMetaBody {
  scope: ReportScope;
  currency: string;
  filters: ReportFilters;
  comparison: Range | null;
}

const DEFAULT_TIMEZONE = 'Asia/Riyadh';
const DEFAULT_CURRENCY = 'SAR';

const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;

/**
 * The organisation's time zone, first day of the week and currency, and "now" / "today" from {@link reportClock}
 * (FR-030). The week start is read here, once per request, so a weekly bucket is the clinic's week and not Sunday's.
 */
export const organizationContext = async (organization_id: string): Promise<OrganizationContext> => {
  const org = await repo.findOrganization(organization_id);
  const timezone = org?.timezone || DEFAULT_TIMEZONE;
  const now = reportClock.now();
  return {
    timezone,
    week_starts_on: org?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON,
    currency: org?.currency || DEFAULT_CURRENCY,
    now,
    today: dateInZone(now, timezone),
  };
};

/**
 * Rule 3 / contracts *Scope refusals* (403 `errors.forbidden`, nothing computed): a report outside the scope
 * (`financial` → appointments, no-shows, patients; `summary` → outstanding), the acquisition part for `summary`, and
 * — for `summary` — any provider but the caller.
 */
export const assertAllowed = (report: ReportKey, scope: ReportScope, query: Pick<ReportQuery, 'part' | 'provider_id'>, actor: Pick<Actor, 'id'>): void => {
  if (!SCOPE_ALLOWS[scope].includes(report)) throw forbidden();
  if (scope !== 'summary') return;
  // 026 (D22, FR-051): `imported` is all-scope only, like `acquisition`.
  if (report === 'patients' && (query.part === 'acquisition' || query.part === 'imported')) throw forbidden();
  if (query.provider_id && query.provider_id !== actor.id) throw forbidden();
};

/** A branch of the caller's organisation, or 404 `errors.branch_not_found` (rule 12, contracts *Common query parameters*). */
export const branchOf = async (branch_id: string, actor: Pick<Actor, 'organization_id'>): Promise<string> => {
  // 047 (MVP v1.45 §6 rule 35): a branch the member does not work in reads as another clinic's.
  if (!(await repo.findBranch(branch_id, actor.organization_id)) || !worksIn(branch_id)) throw notFound('errors.branch_not_found');
  return branch_id;
};

/** A user of the caller's organisation, or 404 `errors.not_found`. */
export const providerOf = async (provider_id: string, actor: Pick<Actor, 'organization_id'>): Promise<string> => {
  if (!(await repo.findProvider(provider_id, actor.organization_id))) throw notFound('errors.not_found');
  return provider_id;
};

/**
 * Rule 4 / 13 (FR-029): the period (default the 1st of the month → today in the organisation's time zone), checked
 * (422 with the field named), the grouping (default by length), the branch (all when omitted) and the provider
 * (`summary`: always the caller). Call {@link assertAllowed} first.
 */
export const resolveFilters = async (query: ReportQuery, actor: Actor, scope: ReportScope): Promise<ResolvedReport> => {
  const context = await organizationContext(actor.organization_id);
  const to = query.to ?? context.today;
  // Only `to` given: its month so far (the client always sends both).
  const from = query.from ?? firstOfMonth(to);
  const errors = validatePeriod(from, to, query.group_by);
  if (errors.length) throw new AppError(422, 'errors.validation_error', errors.map(({ field, key }) => ({ field, key })));
  const [branch_id, provider_id] = await Promise.all([
    // 047: "every branch" is every branch only for `branches:access_all`; a branch-limited member reads their active one.
    query.branch_id ? branchOf(query.branch_id, actor) : allowedBranchIds() ? actor.branch_id : null,
    scope === 'summary' ? actor.id : query.provider_id ? providerOf(query.provider_id, actor) : null,
  ]);
  return { context, filters: { from, to, group_by: query.group_by ?? defaultGrouping(from, to), branch_id, provider_id } };
};

/** `ReportMeta` of an answer (contracts *Common query parameters*), without `generated_at`. */
export const metaOf = (scope: ReportScope, context: OrganizationContext, filters: ReportFilters, comparison: Range | null = null): ReportMetaBody => ({
  scope,
  currency: context.currency,
  filters,
  comparison,
});

// ---- cache (research R7, rule 14) -----------------------------------------------------------------------------------

/** The scope part of a cache key: everyone with `all` shares an answer, so does `financial`; `summary` is per user. */
export const scopeKey = (scope: ReportScope, actor: Pick<Actor, 'id'>): string =>
  scope === 'all' ? 'all' : scope === 'financial' ? 'fin' : `own:${actor.id}`;

/** Query keys that never change an answer (`fresh` recomputes it, `format` / `part` pick how it is sent). */
const NOT_IN_KEY = new Set(['fresh', 'format', 'part']);

/** The filters as a stable string: sorted by name, empty values and the keys above left out. */
export const canonicalFilters = (filters: Readonly<Record<string, unknown>>): string =>
  Object.keys(filters)
    .filter((key) => !NOT_IN_KEY.has(key) && filters[key] !== null && filters[key] !== undefined && filters[key] !== '')
    .sort()
    .map((key) => `${key}=${String(filters[key])}`)
    .join('&');

/** `rpt:<orgId>:<report>:<all|fin|own:<userId>>:<canonical filters>`. */
export const reportCacheKey = (report: ReportKey, scope: ReportScope, actor: Pick<Actor, 'id' | 'organization_id'>, filters: Readonly<Record<string, unknown>>): string =>
  reportKey(actor.organization_id, report, scopeKey(scope, actor), canonicalFilters(filters));

/**
 * A report answer through the cache (10 minutes per report, scope and filter set; `fresh` recomputes and replaces it),
 * stamped with `generated_at` — the time the figures were worked out (FR-033, FR-034; a cache failure computes them
 * directly).
 */
export const cached = <T extends object>(
  report: ReportKey,
  scope: ReportScope,
  actor: Pick<Actor, 'id' | 'organization_id'>,
  filters: Readonly<Record<string, unknown>>,
  loader: () => Promise<T>,
  fresh = false
): Promise<{ generated_at: string } & T> =>
  remember(reportCacheKey(report, scope, actor, filters), REPORT_TTL_SECONDS, async () => ({ generated_at: new Date().toISOString(), ...(await loader()) }), { fresh });

// ---- CSV files and their audit (research R8, rule 15) ---------------------------------------------------------------

/** The period, branch and provider a CSV covers (the outstanding list has no period: its day is the "as of" day). */
export interface ExportFilters {
  from: string;
  to: string;
  branch_id: string | null;
  provider_id?: string | null;
}

/** `<report>-<part>-<from>-<to>.csv`, the report key in kebab case (`revenue-by-doctor-rows-2026-10-01-2026-10-08.csv`). */
export const csvFileName = (report: ReportKey, part: string, filters: Pick<ExportFilters, 'from' | 'to'>): string =>
  `${report.replace(/_/g, '-')}-${part}-${filters.from}-${filters.to}.csv`;

/** `export <report>/<part> csv <from>..<to> branch <id|all> provider <id|all>` (research R8). */
export const exportDescription = (report: ReportKey, part: string, filters: ExportFilters): string =>
  `export ${report}/${part} csv ${filters.from}..${filters.to} branch ${filters.branch_id ?? 'all'} provider ${filters.provider_id ?? 'all'}`;

/** One `export` audit entry per CSV download (FR-037); on-screen reads are never recorded (R16). */
export const recordExport = (actor: Actor, report: ReportKey, part: string, filters: ExportFilters, meta: RequestMeta) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: filters.branch_id ?? actor.branch_id,
    user_id: actor.id,
    action: 'export',
    entity_type: REPORT_ENTITY_TYPE,
    entity_id: actor.organization_id,
    description: exportDescription(report, part, filters),
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** The table a CSV request names (`part`), or the report's first one. */
export const csvPartOf = (report: CsvReport, part: string | undefined): string => part ?? CSV_PARTS[report][0];

/** A list's CSV holds every matching row up to the limit; more → 422 `reports.too_many_rows` (nothing is recorded). */
export const assertCsvRows = (count: number): void => {
  if (count > csvLimits.maxRows) throw new AppError(422, 'reports.too_many_rows');
};

/**
 * Rule 15: one table of an answer as a CSV file in the request language, then its `export` audit entry (FR-037) — the
 * same answer (scope, filters, cache) the screen shows.
 */
const csvOutput = async (report: CsvReport, part: string, data: unknown, filters: ExportFilters, actor: Actor, io: RequestIo): Promise<ReportOutput> => {
  const buffer = buildCsv(report, part, data, { t: io.t, language: io.language });
  await recordExport(actor, report, part, filters, io.meta);
  return { kind: 'csv', buffer, fileName: csvFileName(report, part, filters) };
};

// ---- the reports (one function per route) ---------------------------------------------------------------------------

const json = (data: unknown): ReportOutput => ({ kind: 'json', data });

/** The JSON answer, or — with `format=csv` — the named table of it as a file. */
const answer = (report: CsvReport, query: ReportQuery, data: unknown, filters: ExportFilters, actor: Actor, io: RequestIo): Promise<ReportOutput> | ReportOutput =>
  query.format === 'csv' ? csvOutput(report, csvPartOf(report, query.part), data, filters, actor, io) : json(data);

/**
 * `GET /reports/dashboard` — rule 1 (US1): a branch (the caller's by default) and a day (the organisation's today by
 * default), every scope (the accountant's money only, the doctor's own day). Cached for 5 minutes per branch, day and
 * scope under `rpt:dash:<branch>:<date>:<scope>`, cleared by every write to the branch (`invalidateDashboard`).
 */
export const getDashboard = async (query: ReportQuery, actor: Actor, scope: ReportScope): Promise<ReportOutput> => {
  assertAllowed('dashboard', scope, {}, actor);
  const context = await organizationContext(actor.organization_id);
  const branch_id = query.branch_id ? await branchOf(query.branch_id, actor) : actor.branch_id;
  const date = query.date ?? context.today;
  const key = `${dashboardPrefix(actor.organization_id, branch_id)}${date}:${scopeKey(scope, actor)}`;
  const data = await remember(
    key,
    DASHBOARD_TTL_SECONDS,
    async () => {
      const figures = await buildDashboard({
        organization_id: actor.organization_id, timezone: context.timezone, today: context.today, now: context.now, branch_id, date, scope, actor,
      });
      return { date, branch_id, generated_at: new Date().toISOString(), scope, currency: context.currency, ...figures };
    },
    { fresh: query.fresh }
  );
  return json(data);
};

const revenueInput = (actor: Actor, { context, filters }: ResolvedReport): RevenueInput => ({
  organization_id: actor.organization_id,
  timezone: context.timezone,
  week_starts_on: context.week_starts_on,
  from: filters.from,
  to: filters.to,
  group_by: filters.group_by,
  branch_id: filters.branch_id,
  provider_id: filters.provider_id,
});

/** `GET /reports/revenue` — rule 5 (US2): billed vs collected per bucket, totals, the comparison period, by method. */
/**
 * `GET /reports/overview` - 079 WP-13 T081-01 (COMM-10): one answer composed of the reports a person may read, each figure carrying the report that owns
 * it, the window it covers and its level. It calls the report services rather than the repository, so a figure here and the same figure on its own report
 * are one number by construction; a figure the scope does not allow is absent from the answer rather than null.
 */
export const getOverview = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> =>
  json(await overviewAnswer(query, actor, scope, io,
    { revenue: getRevenue, outstanding: getOutstanding, appointments: getAppointments, patients: getPatients },
    await resolveFilters(query, actor, scope)));

/**
 * `GET /reports/overview/drill` - 079 WP-13 T081-02 (COMM-10): one figure, its breakdown and its rows, every level read out of the one answer the
 * figure came from. The report that owns the figure is called once with the window the composition would have resolved, so a row set cannot come from a
 * different period than the figure above it; a figure this scope may not read is refused by the report itself, and a figure the report carries as a
 * single number is refused by name rather than answered with an empty set.
 */
export const getOverviewDrill = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> =>
  json(await drillAnswer(query, actor, scope, io,
    { revenue: getRevenue, outstanding: getOutstanding, appointments: getAppointments, patients: getPatients },
    await resolveFilters(query, actor, scope),
    query.figure ?? ''));

export const getRevenue = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('revenue', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  const comparison = comparisonPeriod(resolved.filters.from, resolved.filters.to);
  const data = await cached(
    'revenue',
    scope,
    actor,
    { ...resolved.filters, week_starts_on: resolved.context.week_starts_on },
    async () => ({ ...metaOf(scope, resolved.context, resolved.filters, comparison), ...(await revenueAnswer(revenueInput(actor, resolved), comparison)) }),
    query.fresh
  );
  return answer('revenue', query, data, resolved.filters, actor, io);
};

/** `GET /reports/revenue/by-doctor` — rule 6 (US2): per attributed provider, *Not linked*, *Insurance companies*. */
export const getRevenueByDoctor = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('revenue_by_doctor', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  const data = await cached(
    'revenue_by_doctor',
    scope,
    actor,
    { ...resolved.filters, week_starts_on: resolved.context.week_starts_on },
    async () => ({ ...metaOf(scope, resolved.context, resolved.filters), ...(await byDoctorAnswer(revenueInput(actor, resolved))) }),
    query.fresh
  );
  return answer('revenue_by_doctor', query, data, resolved.filters, actor, io);
};

/** `GET /reports/revenue/by-service` — rule 7 (US2): per service or category, with the reconciling rows. */
export const getRevenueByService = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('revenue_by_service', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  const group: ServiceGroup = query.group ?? 'service';
  const data = await cached(
    'revenue_by_service',
    scope,
    actor,
    { ...resolved.filters, group, week_starts_on: resolved.context.week_starts_on },
    async () => ({ ...metaOf(scope, resolved.context, resolved.filters), ...(await byServiceAnswer(revenueInput(actor, resolved), group)) }),
    query.fresh
  );
  return answer('revenue_by_service', query, data, resolved.filters, actor, io);
};

const practiceInput = (actor: Actor, { context, filters }: ResolvedReport): PracticeInput => ({
  organization_id: actor.organization_id,
  timezone: context.timezone,
  week_starts_on: context.week_starts_on,
  today: context.today,
  from: filters.from,
  to: filters.to,
  group_by: filters.group_by,
  branch_id: filters.branch_id,
  provider_id: filters.provider_id,
});

/**
 * `GET /reports/appointments` — rule 8 (US4): status counts with the reschedule moves apart, the rates over settled
 * appointments and their comparison, reminders, per provider, the trend. `all` and the doctor's own (`summary`); the
 * accountant is refused. What is settled depends on the day, so the cache key carries it.
 */
export const getAppointments = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('appointments', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  const comparison = comparisonPeriod(resolved.filters.from, resolved.filters.to);
  const data = await cached(
    'appointments',
    scope,
    actor,
    { ...resolved.filters, today: resolved.context.today, week_starts_on: resolved.context.week_starts_on },
    async () => ({ ...metaOf(scope, resolved.context, resolved.filters, comparison), ...(await appointmentsAnswer(practiceInput(actor, resolved), comparison)) }),
    query.fresh
  );
  return answer('appointments', query, data, resolved.filters, actor, io);
};

/**
 * `GET /reports/no-shows` — rule 9 (US4): the period's no-shows (paged) with their rebookings, and the repeat patients.
 * The CSV of the list holds every no-show of the period (up to the limit), computed directly — not one page and not
 * through the cache; the repeat table is the page answer's.
 */
export const getNoShows = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('no_shows', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  if (query.format === 'csv' && csvPartOf('no_shows', query.part) === 'list') {
    const everything = await noShowsAnswer(practiceInput(actor, resolved), { skip: 0, take: csvLimits.maxRows + 1 });
    assertCsvRows(everything.items.length);
    return csvOutput('no_shows', 'list', everything, resolved.filters, actor, io);
  }
  const page = { skip: query.skip ?? 0, take: query.take ?? DEFAULT_PAGE_SIZE };
  const data = await cached(
    'no_shows',
    scope,
    actor,
    { ...resolved.filters, ...page, week_starts_on: resolved.context.week_starts_on },
    async () => ({ ...metaOf(scope, resolved.context, resolved.filters), ...(await noShowsAnswer(practiceInput(actor, resolved), page)) }),
    query.fresh
  );
  return answer('no_shows', query, data, resolved.filters, actor, io);
};

/**
 * `GET /reports/patients` — rule 10 (US5): seen, new and returning with the trend and the comparison; registrations and,
 * for `all`, their referral sources. The doctor's own (`summary`): the patients they saw, no acquisition (`part=acquisition`
 * is refused by {@link assertAllowed}); the accountant is refused.
 */
export const getPatients = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('patients', scope, query, actor);
  const resolved = await resolveFilters(query, actor, scope);
  const comparison = comparisonPeriod(resolved.filters.from, resolved.filters.to);
  const data = await cached(
    'patients',
    scope,
    actor,
    { ...resolved.filters, week_starts_on: resolved.context.week_starts_on },
    async () => ({
      ...metaOf(scope, resolved.context, resolved.filters, comparison),
      ...(await patientsAnswer(practiceInput(actor, resolved), comparison, scope === 'all')),
    }),
    query.fresh
  );
  return answer('patients', query, data, resolved.filters, actor, io);
};

/**
 * `GET /reports/outstanding` — rule 11 (US3): the patients owing at least `min_balance` (default 0.01) as balances stand
 * on the organisation's today, paged, with the totals, credits due and insurers owe. `all` and `financial` only (the
 * doctor's summary scope is refused by {@link assertAllowed}). No period: the cache key carries the day the debts are
 * aged against. The CSV holds every patient owing at least the minimum (up to the limit), computed directly; its file
 * and audit entry name the day as the period (`<today>..<today>`).
 */
export const getOutstanding = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo): Promise<ReportOutput> => {
  assertAllowed('outstanding', scope, query, actor);
  const context = await organizationContext(actor.organization_id);
  const branch_id = query.branch_id ? await branchOf(query.branch_id, actor) : allowedBranchIds() ? actor.branch_id : null;
  const min_cents = query.min_balance === undefined || query.min_balance === null ? DEFAULT_MIN_BALANCE_UNITS : toUnits(query.min_balance);
  if (query.format === 'csv') {
    const everything = await outstandingAnswer({ organization_id: actor.organization_id, branch_id, today: context.today, min_cents, skip: 0, take: csvLimits.maxRows + 1 });
    assertCsvRows(everything.items.length);
    return csvOutput('outstanding', csvPartOf('outstanding', query.part), everything, { from: context.today, to: context.today, branch_id, provider_id: null }, actor, io);
  }
  const skip = query.skip ?? 0;
  const take = query.take ?? DEFAULT_PAGE_SIZE;
  const data = await cached(
    'outstanding',
    scope,
    actor,
    { branch_id, min_balance: fromUnits(min_cents), skip, take, today: context.today },
    async () => ({
      scope,
      currency: context.currency,
      ...(await outstandingAnswer({ organization_id: actor.organization_id, branch_id, today: context.today, min_cents, skip, take })),
    }),
    query.fresh
  );
  return json(data);
};
