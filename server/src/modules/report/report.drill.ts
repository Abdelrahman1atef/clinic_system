import { fromUnits, toUnits } from '../../shared/currency-context';
import { AppError } from '../../shared/errors';
import type { ReportKey, ReportScope } from './report.constants';
import { OVERVIEW_FIGURES, WINDOWED, valueAt, type OverviewFigure, type ReportCallers } from './report.composition';
import type { Actor, OrganizationContext, ReportFilters, ReportQuery, RequestIo } from './report.service';

/**
 * 079 WP-13 T081-02 (COMM-10): a figure to its breakdown to its rows.
 *
 * The depth is a projection of the answer the figure already came from: one report call, the same resolved window, the same scope, and every level read
 * out of that one answer. So a row set cannot be from a different period than the figure above it - not because a case compares two calls, but because
 * there is only one call. Nothing here queries, sums or re-derives; a figure that moved in its report moves here, and the honesty case checks every
 * declared path against the report that owns it.
 *
 * A depth the report did not give this person is **absent**, not empty: `acquisition` is null for the doctor's own scope, so the registrations drill has
 * no breakdown key at all rather than an empty array a screen would draw as "none". Same rule as T081-01's figures, one level down.
 */
export type DepthSource =
  | { kind: 'array'; path: string; key: string; value: string; label?: string }
  | { kind: 'record'; path: string };

export interface FigureDrill {
  /** One level below the figure: the split of it the report itself carries. */
  breakdown: DepthSource[];
  /** The finest level the same answer carries, when it carries one. */
  rows?: DepthSource[];
  /** When the figure divides by a count, the path to that count and the breakdown keys that make it up. */
  denominator?: { path: string; over?: string[] };
  /** The report carries this figure as one number with nothing behind it; the drill refuses it by name rather than answering an empty set. */
  leaf?: string;
  /** The path to the count of a paged row set, so a short page says so instead of looking like the whole population. */
  page?: { total: string };
}

export interface DepthRow {
  key: string;
  label: string | null;
  value: number | string | null;
}

export interface DrillDepth {
  rows: DepthRow[];
  /** The rows added up in their own units: a number of things, or money as a 2-decimal string. */
  total: number | string | null;
  /** True when the rows are a page of a longer set: the count behind the figure is the figure, not this length. */
  truncated: boolean;
}

export interface DrillAnswer {
  generated_at: string;
  scope: ReportScope;
  currency: string;
  filters: { from: string; to: string; branch_id: string | null };
  figure: { key: string } & OverviewFigure;
  breakdown?: DrillDepth;
  rows?: DrillDepth;
  /** The count the figure divides by, read from the same answer, and - when the declaration names them - the same count added up from its rows. */
  denominator?: { path: string; value: unknown; from_rows?: number };
}

const money = (field: string): DepthSource[] => [{ kind: 'array', path: 'rows', key: 'period', value: field }];
const METHODS: DepthSource[] = [{ kind: 'array', path: 'by_method.methods', key: 'method', value: 'net' }];
const STATUSES: DepthSource[] = [{ kind: 'record', path: 'by_status' }];
const TREND = (field: string): DepthSource[] => [{ kind: 'array', path: 'trend', key: 'period', value: field }];
const ACQUISITION: DepthSource[] = [{ kind: 'array', path: 'acquisition', key: 'source', value: 'count' }];
const PATIENTS: DepthSource[] = [{ kind: 'array', path: 'items', key: 'patient.name', value: 'outstanding' }];
const SETTLED = { path: 'settled', over: ['completed', 'cancelled', 'no_show'] };

/**
 * The drill for each figure the overview can show, by the same key. Declared as paths rather than code so the honesty case can check every one against
 * the report that owns it: a report that renames a field reds that case instead of leaving a screen drilling into nothing.
 */
export const FIGURE_DRILLS: Record<string, FigureDrill> = {
  // Rule 5: money over the period, split by the period and by the method it came in.
  'totals.billed': { breakdown: money('billed'), rows: METHODS },
  'totals.net_billed': { breakdown: money('net_billed'), rows: METHODS },
  'totals.collected': { breakdown: money('collected'), rows: METHODS },
  'totals.collection_ratio': { breakdown: money('collected'), rows: METHODS, denominator: { path: 'totals.billed' } },
  // Rule 11: a balance as of now, aged by due date, with the patients behind it.
  'totals.outstanding': { breakdown: [{ kind: 'record', path: 'totals.buckets' }], rows: PATIENTS, page: { total: 'total' } },
  'totals.patients': { breakdown: PATIENTS, page: { total: 'total' } },
  insurers_owe: { breakdown: [], leaf: 'the outstanding report carries what insurers owe as one figure for the clinic, with no per-insurer rows behind it' },
  // Rule 8: the period's appointments, split by period and by status; the rates divide by the settled ones.
  total: { breakdown: TREND('total'), rows: STATUSES },
  no_show_rate: { breakdown: TREND('no_show'), rows: STATUSES, denominator: SETTLED },
  cancellation_rate: { breakdown: TREND('cancelled'), rows: STATUSES, denominator: SETTLED },
  // Rule 10: patients over the period; the registrations split by where they came from, which the doctor's own scope does not get.
  seen: { breakdown: TREND('seen') },
  new: { breakdown: TREND('new') },
  returning: { breakdown: TREND('returning') },
  registrations: { breakdown: ACQUISITION },
};

/**
 * The total of a row set in its own units: a count when the values are numbers, money when they are strings.
 *
 * Money is summed in the **clinic currency's minor units** and written with its digits (`toUnits`/`fromUnits`), never with a literal two: a three-digit
 * currency would lose its third digit here and nothing on the answer would say so - the same defect the credit note had in #886, one layer over.
 */
const totalOf = (rows: readonly DepthRow[]): number | string | null => {
  const values = rows.map((row) => row.value).filter((value): value is number | string => value !== null);
  if (values.length === 0) return null;
  if (values.every((value) => typeof value === 'number')) return values.reduce<number>((sum, value) => sum + Number(value), 0);
  return fromUnits(values.reduce<number>((sum, value) => sum + toUnits(value), 0));
};

/**
 * Read the declared depths out of one answer. A source whose path is missing or null is skipped, and when every source is missing the depth is
 * **undefined** rather than an empty set: the report did not give this person that level, and an empty array would say it gave nothing.
 */
const project = (answer: unknown, sources: readonly DepthSource[], page?: { total: string }): DrillDepth | undefined => {
  const rows: DepthRow[] = [];
  let found = false;
  for (const source of sources) {
    const node = valueAt(answer, source.path);
    if (source.kind === 'record') {
      if (!node || typeof node !== 'object') continue;
      found = true;
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) rows.push({ key, label: null, value: (value ?? null) as number | string | null });
      continue;
    }
    if (!Array.isArray(node)) continue;
    found = true;
    for (const item of node) {
      const value = valueAt(item, source.value);
      const label = source.label ? valueAt(item, source.label) : null;
      rows.push({ key: String(valueAt(item, source.key) ?? ''), label: label === undefined ? null : (label as string | null), value: (value ?? null) as number | string | null });
    }
  }
  if (!found) return undefined;
  const behind = page ? Number(valueAt(answer, page.total)) : null;
  return { rows, total: totalOf(rows), truncated: behind !== null && !Number.isNaN(behind) && rows.length < behind };
};

/**
 * `GET /reports/overview/drill` - one figure, its breakdown and its rows, all from the report that owns the figure, called once with the window the
 * composition would have resolved. A figure this scope may not read is refused **by the report itself** (`assertAllowed`, 403, nothing computed): this
 * file deliberately holds no allow-list of its own, because `assertAllowed` also refuses the patients acquisition part and a provider that is not the
 * caller, and a copy here would be a second permission model that stays right only until the next rule is added to the first.
 */
export const drillAnswer = async (
  query: ReportQuery,
  actor: Actor,
  scope: ReportScope,
  io: RequestIo,
  callers: ReportCallers,
  resolved: { filters: ReportFilters; context: Pick<OrganizationContext, 'currency'> },
  key: string
): Promise<DrillAnswer> => {
  const declared = OVERVIEW_FIGURES.find((figure) => figure.path === key);
  if (!declared) throw new AppError(422, 'errors.validation_error', [{ field: 'figure', key: 'validation.invalid_value' }]);
  const drill = FIGURE_DRILLS[key];
  if (!drill) throw new AppError(422, 'errors.validation_error', [{ field: 'figure', key: 'validation.invalid_value' }]);
  const source: ReportKey = declared.source;
  if (drill.leaf) throw new AppError(422, 'errors.figure_has_no_depth', [{ field: 'figure', key: 'errors.figure_has_no_depth', code: 'figure_has_no_depth' }]);

  const caller = callers[source];
  if (!caller) throw new Error(`the drill has no caller for ${source}`);
  const asked: ReportQuery = { ...query, from: resolved.filters.from, to: resolved.filters.to, branch_id: resolved.filters.branch_id ?? undefined, provider_id: resolved.filters.provider_id ?? undefined };
  // One call, one answer: every depth below is read out of this object, which is what makes the periods agree.
  const output = await caller(asked, actor, scope, io);
  const answer = output.kind === 'json' ? output.data : null;

  const value = valueAt(answer, declared.path);
  // The composition omits a figure its report answered null for; a drill cannot open a figure that is not on the answer, and a null here would read as a
  // zero on a screen that drew it. So it refuses by name, which is the same fact the absence states.
  if (value === null || value === undefined) {
    throw new AppError(404, 'errors.figure_not_on_answer', [{ field: 'figure', key: 'errors.figure_not_on_answer', code: 'figure_not_on_answer' }]);
  }
  const filters = resolved.filters;
  const level = filters.branch_id ? ('branch' as const) : ('clinic' as const);
  const breakdown = project(answer, drill.breakdown);
  const rows = drill.rows ? project(answer, drill.rows, drill.page) : undefined;
  // The count the figure divides by, and - when the declaration names the rows that make it up - the same count added up from those rows. Two numbers
  // from one answer: a drill whose rows do not add up to its denominator says so here rather than on a screen.
  const denominator = drill.denominator
    ? {
        path: drill.denominator.path,
        value: valueAt(answer, drill.denominator.path) ?? null,
        ...(drill.denominator.over && rows
          ? { from_rows: rows.rows.filter((row) => drill.denominator!.over!.includes(row.key)).reduce((sum, row) => sum + Number(row.value ?? 0), 0) }
          : {}),
      }
    : undefined;

  return {
    generated_at: new Date().toISOString(),
    scope,
    currency: resolved.context.currency,
    filters,
    figure: { key, value, source, kind: declared.kind, level, branch_id: filters.branch_id, window: WINDOWED.has(source) ? { from: filters.from, to: filters.to } : null },
    ...(breakdown ? { breakdown } : {}),
    ...(rows ? { rows } : {}),
    ...(denominator ? { denominator } : {}),
  };
};
