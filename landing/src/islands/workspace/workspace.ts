/**
 * 033 (MVP v1.28 G28; LANDING §5 S5a): the workspace cards and the "N workflows" count come only from a specialty's
 * included coverage lines — what the console curates as truly built — so the journey can never claim a module the
 * registry does not include. Keyed lines get their icon and tour step, in the fixed order below; lines without a key
 * follow as plain cards; not-yet lines are listed apart.
 */
export const COVERAGE_KEYS = [
  'appointments', 'patients', 'visits', 'intake', 'dental_chart', 'perio', 'treatment_plans', 'documents', 'billing',
  'insurance', 'messaging', 'follow_ups', 'reports',
] as const;
export type CoverageKey = (typeof COVERAGE_KEYS)[number];

export interface CoverageLine {
  text: string;
  text_ar: string;
  included: boolean;
  key?: CoverageKey | null;
}

export type TourStep = 'today' | 'hub' | 'visit' | 'chart' | 'perio' | 'plan' | 'invoice';

/** Which tour step a card opens (cards without one open the tour at its start). */
export const TOUR_STEP_OF: Partial<Record<CoverageKey, TourStep>> = {
  appointments: 'today',
  patients: 'hub',
  visits: 'visit',
  intake: 'visit',
  dental_chart: 'chart',
  perio: 'perio',
  treatment_plans: 'plan',
  billing: 'invoice',
  insurance: 'invoice',
};

export interface WorkspaceCard {
  id: string;
  text: string;
  key: CoverageKey | null;
  step: TourStep | null;
}

const isKey = (value: unknown): value is CoverageKey => typeof value === 'string' && (COVERAGE_KEYS as readonly string[]).includes(value);

/** The cards of the workspace scene, in the visitor's language. */
export const workspaceCards = (coverage: readonly CoverageLine[], lang: 'en' | 'ar'): WorkspaceCard[] => {
  const included = coverage.filter((line) => line.included);
  const keyed = included.filter((line) => isKey(line.key)).sort((a, b) => COVERAGE_KEYS.indexOf(a.key as CoverageKey) - COVERAGE_KEYS.indexOf(b.key as CoverageKey));
  const plain = included.filter((line) => !isKey(line.key));
  return [...keyed, ...plain].map((line, index) => {
    const key = isKey(line.key) ? line.key : null;
    return { id: key ?? `line-${index}`, text: lang === 'ar' ? line.text_ar || line.text : line.text, key, step: key ? (TOUR_STEP_OF[key] ?? null) : null };
  });
};

/** "N workflows": the number of included lines, shown only for available / partial specialties and only when > 0. */
export const workflowCount = (specialty: { status: string; coverage: readonly CoverageLine[] }): number | null => {
  if (specialty.status !== 'available' && specialty.status !== 'partial') return null;
  const n = specialty.coverage.filter((line) => line.included).length;
  return n > 0 ? n : null;
};

/** What a partial specialty does not include yet (listed honestly after the scene). */
export const notYetLines = (coverage: readonly CoverageLine[], lang: 'en' | 'ar'): string[] =>
  coverage.filter((line) => !line.included).map((line) => (lang === 'ar' ? line.text_ar || line.text : line.text));
