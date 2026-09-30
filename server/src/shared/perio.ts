/**
 * Spec §10 (v1.12) Periodontal Charting rules P2, P3, P5, P6 and P9 as pure functions.
 * No imports, no I/O: `client/src/components/perio/metrics.ts` mirrors this file line by line and both
 * are checked against `tests/fixtures/perio-reference.json` (research R3).
 */

export type SiteCode = 'mb' | 'b' | 'db' | 'ml' | 'l' | 'dl';
export type FurcationEntrance = 'b' | 'l' | 'm' | 'd';
export type PerioSide = 'buccal' | 'lingual';

/** Six probing sites; lingual is palatal on upper teeth. */
export const SITE_CODES: readonly SiteCode[] = ['mb', 'b', 'db', 'ml', 'l', 'dl'];
export const BUCCAL: readonly SiteCode[] = ['mb', 'b', 'db'];
export const LINGUAL: readonly SiteCode[] = ['ml', 'l', 'dl'];

const UPPER_MOLARS = [1, 2, 3, 14, 15, 16];
const LOWER_MOLARS = [17, 18, 19, 30, 31, 32];
const UPPER_FIRST_PREMOLARS = [5, 12];

/** P3 — the furcation entrances a permanent tooth (Universal 1-32) has; every other tooth has none. */
export const furcationEntrances = (tooth: number): FurcationEntrance[] => {
  if (UPPER_MOLARS.includes(tooth)) return ['b', 'm', 'd'];
  if (LOWER_MOLARS.includes(tooth)) return ['b', 'l'];
  if (UPPER_FIRST_PREMOLARS.includes(tooth)) return ['m', 'd'];
  return [];
};

/** P2 — probing depth + gingival margin (recession positive), only when both exist. Never stored. */
export const attachmentLevel = (probingDepth: number | null | undefined, gingivalMargin: number | null | undefined): number | null =>
  probingDepth == null || gingivalMargin == null ? null : probingDepth + gingivalMargin;

export interface ProbingStep {
  tooth: number;
  side: PerioSide;
  site: SiteCode;
}

/** The midline lies between teeth 8/9 (upper) and 24/25 (lower): `true` for the half that starts each arch pass. */
const isFirstHalf = (tooth: number): boolean => tooth <= (tooth <= 16 ? 8 : 24);

/** Sites of one tooth in the direction of travel: toward the midline runs distal -> mesial. */
const sitesInTravel = (tooth: number, side: PerioSide, towardMidline: boolean): SiteCode[] => {
  const [mesial, middle, distal] = side === 'buccal' ? BUCCAL : LINGUAL;
  return towardMidline ? [distal, middle, mesial] : [mesial, middle, distal];
};

const range = (from: number, to: number): number[] => {
  const out: number[] = [];
  const step = from <= to ? 1 : -1;
  for (let n = from; n !== to + step; n += step) out.push(n);
  return out;
};

const pass = (from: number, to: number, side: PerioSide): ProbingStep[] =>
  range(from, to).flatMap((tooth) => {
    // A pass heads toward the midline through its first half and away from it through its second half.
    const forward = from < to;
    const towardMidline = forward ? isFirstHalf(tooth) : !isFirstHalf(tooth);
    return sitesInTravel(tooth, side, towardMidline).map((site) => ({ tooth, side, site }));
  });

/**
 * P5 — upper buccal patient-right -> left (1..16), upper palatal back (16..1), lower lingual patient-left ->
 * right (17..32), lower buccal back (32..17). 192 steps; skipped teeth are passed over by the caller.
 */
export const PROBING_ORDER: readonly ProbingStep[] = [
  ...pass(1, 16, 'buccal'),
  ...pass(16, 1, 'lingual'),
  ...pass(17, 32, 'lingual'),
  ...pass(32, 17, 'buccal'),
];

// ---- P6 summary --------------------------------------------------------------------------------------

export interface PerioSiteInput {
  probing_depth?: number | null;
  gingival_margin?: number | null;
  bleeding?: boolean;
  suppuration?: boolean;
}

export interface PerioToothInput {
  tooth_number: number;
  skipped?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>>;
  sites?: Partial<Record<SiteCode, PerioSiteInput | null | undefined>>;
}

export interface PerioSummary {
  bop_pct: number | null;
  mean_pd: number | null;
  mean_cal: number | null;
  sites_ge4: number;
  sites_ge6: number;
  mobile_teeth: number;
  furcation_teeth: number;
  measured_teeth: number;
  measured_sites: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * P6 — figures over the measured sites: sites of teeth that are not skipped and that have a probing depth.
 * Percentages and means are rounded to one decimal and are null when nothing was measured (mean_cal: when no
 * measured site has a margin).
 */
export const summarize = (teeth: readonly PerioToothInput[]): PerioSummary => {
  let measuredSites = 0;
  let measuredTeeth = 0;
  let bleeding = 0;
  let depthSum = 0;
  let calSum = 0;
  let calCount = 0;
  let ge4 = 0;
  let ge6 = 0;
  let mobile = 0;
  let furcation = 0;

  for (const tooth of teeth) {
    if (tooth.skipped) continue;
    if ((tooth.mobility ?? 0) >= 1) mobile += 1;
    if (Object.values(tooth.furcation ?? {}).some((grade) => (grade ?? 0) >= 1)) furcation += 1;

    let toothMeasured = false;
    for (const code of SITE_CODES) {
      const site = tooth.sites?.[code];
      if (!site || site.probing_depth == null) continue;
      toothMeasured = true;
      measuredSites += 1;
      depthSum += site.probing_depth;
      if (site.bleeding) bleeding += 1;
      if (site.probing_depth >= 4) ge4 += 1;
      if (site.probing_depth >= 6) ge6 += 1;
      const cal = attachmentLevel(site.probing_depth, site.gingival_margin);
      if (cal != null) {
        calSum += cal;
        calCount += 1;
      }
    }
    if (toothMeasured) measuredTeeth += 1;
  }

  return {
    bop_pct: measuredSites > 0 ? round1((bleeding / measuredSites) * 100) : null,
    mean_pd: measuredSites > 0 ? round1(depthSum / measuredSites) : null,
    mean_cal: calCount > 0 ? round1(calSum / calCount) : null,
    sites_ge4: ge4,
    sites_ge6: ge6,
    mobile_teeth: mobile,
    furcation_teeth: furcation,
    measured_teeth: measuredTeeth,
    measured_sites: measuredSites,
  };
};

// ---- P9 comparison ---------------------------------------------------------------------------------

export type CompareFlag = 'worse' | 'better' | null;

export interface SiteChange {
  tooth_number: number;
  site: SiteCode;
  pd_a: number;
  pd_b: number;
  delta_pd: number;
  cal_a: number | null;
  cal_b: number | null;
  delta_cal: number | null;
  flag: CompareFlag;
}

export type SummaryDelta = { [K in keyof PerioSummary]: number | null };

export interface PerioComparison {
  changes: SiteChange[];
  summary_delta: SummaryDelta;
}

const delta = (a: number | null, b: number | null, decimals: boolean): number | null =>
  a == null || b == null ? null : decimals ? round1(b - a) : b - a;

/**
 * P9 — `a` is the earlier exam, `b` the later. Only sites with a probing depth in both exams, on teeth skipped
 * in neither, are compared. A depth change of 2 mm or more is flagged (`worse` when deeper, `better` when
 * shallower); attachment-level changes are shown but never flagged. The summary delta is `b - a` of the two
 * (rounded) summaries.
 */
export const compareExams = (a: readonly PerioToothInput[], b: readonly PerioToothInput[]): PerioComparison => {
  const byNumber = new Map(b.map((tooth) => [tooth.tooth_number, tooth]));
  const changes: SiteChange[] = [];

  const ordered = [...a].sort((x, y) => x.tooth_number - y.tooth_number);
  for (const before of ordered) {
    const after = byNumber.get(before.tooth_number);
    if (!after || before.skipped || after.skipped) continue;
    for (const code of SITE_CODES) {
      const siteA = before.sites?.[code];
      const siteB = after.sites?.[code];
      if (!siteA || !siteB || siteA.probing_depth == null || siteB.probing_depth == null) continue;
      const change = siteB.probing_depth - siteA.probing_depth;
      const calA = attachmentLevel(siteA.probing_depth, siteA.gingival_margin);
      const calB = attachmentLevel(siteB.probing_depth, siteB.gingival_margin);
      changes.push({
        tooth_number: before.tooth_number,
        site: code,
        pd_a: siteA.probing_depth,
        pd_b: siteB.probing_depth,
        delta_pd: change,
        cal_a: calA,
        cal_b: calB,
        delta_cal: delta(calA, calB, false),
        flag: change >= 2 ? 'worse' : change <= -2 ? 'better' : null,
      });
    }
  }

  const sa = summarize(a);
  const sb = summarize(b);
  return {
    changes,
    summary_delta: {
      bop_pct: delta(sa.bop_pct, sb.bop_pct, true),
      mean_pd: delta(sa.mean_pd, sb.mean_pd, true),
      mean_cal: delta(sa.mean_cal, sb.mean_cal, true),
      sites_ge4: sb.sites_ge4 - sa.sites_ge4,
      sites_ge6: sb.sites_ge6 - sa.sites_ge6,
      mobile_teeth: sb.mobile_teeth - sa.mobile_teeth,
      furcation_teeth: sb.furcation_teeth - sa.furcation_teeth,
      measured_teeth: sb.measured_teeth - sa.measured_teeth,
      measured_sites: sb.measured_sites - sa.measured_sites,
    },
  };
};
