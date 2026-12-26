import { SCOPE_ALLOWS, type ReportKey, type ReportScope } from './report.constants';
// Type-only: the callers are handed in by `report.service.ts`, so the two files do not import each other at runtime.
import type { Actor, ReportOutput, ReportQuery, RequestIo } from './report.service';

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
export interface OverviewFigure {
  value: unknown;
  /** Which report owns the number: the route a reader can open to see it in full. */
  source: ReportKey;
  /** `branch` when the figure is one branch's, `clinic` when the answer covers every branch the caller may read. */
  level: 'branch' | 'clinic';
  branch_id: string | null;
  window: { from: string; to: string };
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
export const OVERVIEW_FIGURES: ReadonlyArray<{ path: string; source: ReportKey }> = [
  { path: 'totals.billed', source: 'revenue' },
  { path: 'totals.net_billed', source: 'revenue' },
  { path: 'totals.collected', source: 'revenue' },
  { path: 'totals.collection_ratio', source: 'revenue' },
  { path: 'totals.outstanding', source: 'outstanding' },
  { path: 'totals.patients', source: 'outstanding' },
  { path: 'insurers_owe', source: 'outstanding' },
  { path: 'total', source: 'appointments' },
  { path: 'no_show_rate', source: 'appointments' },
  { path: 'cancellation_rate', source: 'appointments' },
  { path: 'seen', source: 'patients' },
  { path: 'new', source: 'patients' },
  { path: 'returning', source: 'patients' },
  { path: 'registrations', source: 'patients' },
];

/** The value at a dotted path, or undefined when the answer does not carry it. */
export const valueAt = (answer: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), answer);

/** The report call that owns each source - the service's own getters, handed in so this file imports no runtime value from it. */
export type ReportCallers = Partial<Record<ReportKey, (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo) => Promise<ReportOutput>>>;

const dataOf = (output: ReportOutput): unknown => (output.kind === 'json' ? output.data : null);

export const overviewAnswer = async (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo, callers: ReportCallers): Promise<OverviewAnswer> => {
  // Only the reports this scope may read, each called with the caller's own query, so the composition inherits the refusals instead of re-stating them.
  const sources = [...new Set(OVERVIEW_FIGURES.map((figure) => figure.source))].filter((source) => SCOPE_ALLOWS[scope].includes(source));
  const answers = new Map<ReportKey, unknown>();
  for (const source of sources) {
    const caller = callers[source];
    if (!caller) throw new Error(`the composition has no caller for ${source}`);
    answers.set(source, dataOf(await caller(query, actor, scope, io)));
  }

  const first = [...answers.values()][0] as { filters?: { from: string; to: string; branch_id: string | null }; currency?: string } | undefined;
  const filters = { from: first?.filters?.from ?? '', to: first?.filters?.to ?? '', branch_id: first?.filters?.branch_id ?? null };
  const level = filters.branch_id ? ('branch' as const) : ('clinic' as const);

  const figures: Record<string, OverviewFigure> = {};
  for (const { path, source } of OVERVIEW_FIGURES) {
    if (!answers.has(source)) continue;
    const value = valueAt(answers.get(source), path);
    // Absent, not null: a figure this person may not see, or one the report itself could not give, is not on the answer at all.
    if (value === null || value === undefined) continue;
    figures[path] = { value, source, level, branch_id: filters.branch_id, window: { from: filters.from, to: filters.to } };
  }

  return {
    generated_at: new Date().toISOString(),
    scope,
    currency: first?.currency ?? '',
    filters,
    figures,
  };
};
