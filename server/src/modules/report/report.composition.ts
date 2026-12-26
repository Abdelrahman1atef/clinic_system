import { SCOPE_ALLOWS, type ReportKey, type ReportScope } from './report.constants';

// Everything comes in as an argument - the callers and the resolved window - so this file imports no runtime value from `report.service.ts`, which imports
// it. Importing the getters directly made a cycle once and every caller came out undefined (#883).
import type { Actor, OrganizationContext, ReportFilters, ReportOutput, ReportQuery, RequestIo } from './report.service';

/**
 * 079 WP-13 T081-01 (COMM-10): one answer composed of the reports, so a figure on the owner's screen and the report behind it are the same number.
 *
 * The composition calls each report's own service function and reads the figures out of its answer. It does not query, sum or re-derive anything, so it
 * cannot disagree with the report it names - and each figure says which report it came from, what window it covers and what level it is on, which is what
 * lets a screen put "this branch" beside a number instead of leaving the reader to guess.
 *
 * A figure a person may not see is **absent**, not null and not zero: a report the scope does not allow is never called, and a figure whose value is null
 * in its own report's answer is left out rather than passed through. The client renders what is there.
 */
/** What a figure counts in: clinic money, a number of things, or a 0-1 rate. Declared, never guessed from the key's name. */
export type FigureKind = 'money' | 'count' | 'rate';

export interface OverviewFigure {
  value: unknown;
  /** Which report owns the number: the route a reader can open to see it in full. */
  source: ReportKey;
  /**
   * How to read and format the value. It is declared here rather than inferred from the key because a name is not a type: `registrations` contains
   * "ratio", and a formatter that decided by substring drew 18 registrations as 1800% on a real screen (#893). A figure added without a kind does not
   * compile, which is the guard.
   */
  kind: FigureKind;
  /** `branch` when the figure is one branch's, `clinic` when the answer covers every branch the caller may read. */
  level: 'branch' | 'clinic';
  branch_id: string | null;
  /** The window the figure covers, or null when its report is not a period report: a balance is true as of now, and labelling it with a range would say it covers one. */
  window: { from: string; to: string } | null;
}

export interface OverviewAnswer {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: { from: string; to: string; branch_id: string | null };
  figures: Record<string, OverviewFigure>;
}

/**
 * The figures the composition lifts, by the path they sit at in their own report's answer. The paths are checked against the reports themselves by
 * `tests/reports/overview.test.ts`: a report that renames or moves a figure fails that case rather than leaving the screen showing a stale number.
 */
/** The reports that answer over a period. `outstanding` does not: it is a balance as of the moment it is read, so its figures carry no window. */
export const WINDOWED: ReadonlySet<ReportKey> = new Set<ReportKey>(['revenue', 'appointments', 'patients']);

export const OVERVIEW_FIGURES: ReadonlyArray<{ path: string; source: ReportKey; kind: FigureKind }> = [
  { path: 'totals.billed', source: 'revenue', kind: 'money' },
  { path: 'totals.net_billed', source: 'revenue', kind: 'money' },
  { path: 'totals.collected', source: 'revenue', kind: 'money' },
  { path: 'totals.collection_ratio', source: 'revenue', kind: 'rate' },
  { path: 'totals.outstanding', source: 'outstanding', kind: 'money' },
  { path: 'totals.patients', source: 'outstanding', kind: 'count' },
  { path: 'insurers_owe', source: 'outstanding', kind: 'money' },
  { path: 'total', source: 'appointments', kind: 'count' },
  { path: 'no_show_rate', source: 'appointments', kind: 'rate' },
  { path: 'cancellation_rate', source: 'appointments', kind: 'rate' },
  { path: 'seen', source: 'patients', kind: 'count' },
  { path: 'new', source: 'patients', kind: 'count' },
  { path: 'returning', source: 'patients', kind: 'count' },
  { path: 'registrations', source: 'patients', kind: 'count' },
];

/** The value at a dotted path, or undefined when the answer does not carry it. */
export const valueAt = (answer: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), answer);

/** The report call that owns each source - the service's own getters, handed in so this file imports no runtime value from it. */
export type ReportCallers = Partial<Record<ReportKey, (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo) => Promise<ReportOutput>>>;

const dataOf = (output: ReportOutput): unknown => (output.kind === 'json' ? output.data : null);

export const overviewAnswer = async (
  query: ReportQuery,
  actor: Actor,
  scope: ReportScope,
  io: RequestIo,
  callers: ReportCallers,
  resolved: { filters: ReportFilters; context: Pick<OrganizationContext, 'currency'> }
): Promise<OverviewAnswer> => {
  // The window, the branch and the currency are resolved once, by the caller, and handed to every report. Reading them back off one report's answer would
  // label every figure with that report's range: correct only while every report defaults the same way, and silently wrong on a financial figure the day
  // one of them does not. The reports resolve their own filters from the same query, so their echo agrees - and the suite asserts that it does.
  const asked: ReportQuery = {
    ...query,
    from: resolved.filters.from,
    to: resolved.filters.to,
    branch_id: resolved.filters.branch_id ?? undefined,
    provider_id: resolved.filters.provider_id ?? undefined,
  };

  // Only the reports this scope may read, each called with the resolved query, so the composition inherits the refusals instead of re-stating them.
  const sources = [...new Set(OVERVIEW_FIGURES.map((figure) => figure.source))].filter((source) => SCOPE_ALLOWS[scope].includes(source));
  const answers = new Map<ReportKey, unknown>();
  for (const source of sources) {
    const caller = callers[source];
    if (!caller) throw new Error(`the composition has no caller for ${source}`);
    answers.set(source, dataOf(await caller(asked, actor, scope, io)));
  }

  const filters: ReportFilters = resolved.filters;
  const level = filters.branch_id ? ('branch' as const) : ('clinic' as const);

  const figures: Record<string, OverviewFigure> = {};
  for (const { path, source, kind } of OVERVIEW_FIGURES) {
    if (!answers.has(source)) continue;
    const value = valueAt(answers.get(source), path);
    // Absent, not null: a figure this person may not see, or one the report itself could not give, is not on the answer at all.
    if (value === null || value === undefined) continue;
    figures[path] = { value, source, kind, level, branch_id: filters.branch_id, window: WINDOWED.has(source) ? { from: filters.from, to: filters.to } : null };
  }

  return {
    generated_at: new Date().toISOString(),
    scope,
    currency: resolved.context.currency,
    filters,
    figures,
  };
};
