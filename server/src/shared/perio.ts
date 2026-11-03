/**
 * Spec §10 (v1.12) Periodontal Charting rules P2, P3, P5, P6 and P9 as pure functions; v1.16 (021 research R18)
 * adds P10 (index sets), P11 (summary additions) and P12 (recession, Cairo type).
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
const sitesInTravel = (_tooth: number, side: PerioSide, towardMidline: boolean): SiteCode[] => {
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

// ---- R19 probing orders (FR-064) ---------------------------------------------------------------------

/** The eight quadrant/side segments a custom order lists once each (`user.constants.ts PERIO_SEGMENTS`). */
export const PERIO_SEGMENTS = ['ur_b', 'ul_b', 'ul_o', 'ur_o', 'll_o', 'lr_o', 'lr_b', 'll_b'] as const;
export type PerioSegmentId = (typeof PERIO_SEGMENTS)[number];
export type ProbingDirection = 'md' | 'dm';
export interface CustomProbingStep {
  segment: PerioSegmentId;
  direction: ProbingDirection;
}
export type ProbingOrderKind = 'standard' | 'bern' | 'right_to_left' | 'custom';

/** Mesial and distal tooth of each segment (Universal numbering) and its side. */
const SEGMENT_RANGE: Record<PerioSegmentId, { mesial: number; distal: number; side: PerioSide }> = {
  ur_b: { mesial: 8, distal: 1, side: 'buccal' },
  ul_b: { mesial: 9, distal: 16, side: 'buccal' },
  ul_o: { mesial: 9, distal: 16, side: 'lingual' },
  ur_o: { mesial: 8, distal: 1, side: 'lingual' },
  ll_o: { mesial: 24, distal: 17, side: 'lingual' },
  lr_o: { mesial: 25, distal: 32, side: 'lingual' },
  lr_b: { mesial: 25, distal: 32, side: 'buccal' },
  ll_b: { mesial: 24, distal: 17, side: 'buccal' },
};

const segmentPass = (step: CustomProbingStep): ProbingStep[] => {
  const { mesial, distal, side } = SEGMENT_RANGE[step.segment];
  return step.direction === 'md' ? pass(mesial, distal, side) : pass(distal, mesial, side);
};

/**
 * R19 — `standard` is `PROBING_ORDER` unchanged; `bern` (University of Bern standard: upper buccal 18->28, upper
 * palatal 28->18, lower buccal 38->48, lower lingual 48->38 in FDI) visits the lower arch buccal-then-lingual
 * instead of `standard`'s lingual-then-buccal; `right_to_left` keeps the patient's right-to-left direction on
 * every pass instead of serpentine (both sides of both jaws run right -> left). `custom` needs all eight
 * `PERIO_SEGMENTS` exactly once with a direction each; invalid input (wrong length, a repeat or missing segment,
 * an unknown direction) returns `null` so the caller falls back or refuses the write.
 */
export const probingOrder = (kind: ProbingOrderKind, custom?: readonly CustomProbingStep[]): readonly ProbingStep[] | null => {
  if (kind === 'standard') return PROBING_ORDER;
  if (kind === 'bern') {
    return [...pass(1, 16, 'buccal'), ...pass(16, 1, 'lingual'), ...pass(17, 32, 'buccal'), ...pass(32, 17, 'lingual')];
  }
  if (kind === 'right_to_left') {
    return [...pass(1, 16, 'buccal'), ...pass(1, 16, 'lingual'), ...pass(32, 17, 'buccal'), ...pass(32, 17, 'lingual')];
  }
  if (!custom || custom.length !== 8) return null;
  const seen = new Set<PerioSegmentId>();
  for (const step of custom) {
    if (!(PERIO_SEGMENTS as readonly string[]).includes(step.segment)) return null;
    if (step.direction !== 'md' && step.direction !== 'dm') return null;
    if (seen.has(step.segment)) return null;
    seen.add(step.segment);
  }
  if (seen.size !== PERIO_SEGMENTS.length) return null;
  return custom.flatMap(segmentPass);
};

// ---- P6 summary --------------------------------------------------------------------------------------

export interface PerioSiteInput {
  probing_depth?: number | null;
  gingival_margin?: number | null;
  /** Audit CLN-05 (D12): null / absent = not recorded (counted as no bleeding in the summaries, but never read as "health" by the assessment). */
  bleeding?: boolean | null;
  suppuration?: boolean;
  /** v1.16 P10: O'Leary plaque (null = not assessed), Silness–Löe PI, Löe–Silness GI, Mombelli mPI / mBI (0-3). */
  plaque?: boolean | null;
  plaque_index?: number | null;
  gingival_index?: number | null;
  mpi?: number | null;
  mbi?: number | null;
}

export interface PerioToothInput {
  tooth_number: number;
  skipped?: boolean;
  /** v1.16 P13: Mombelli's indices count on implant readings only. */
  implant?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>>;
  /** v1.16 P12: the recession set — phenotype per tooth; keratinised width, Miller class, CEJ visible, step per side. */
  phenotype?: string | null;
  ktw_b?: number | null;
  ktw_l?: number | null;
  miller_b?: number | null;
  miller_l?: number | null;
  cej_visible_b?: boolean | null;
  cej_visible_l?: boolean | null;
  step_b?: boolean | null;
  step_l?: boolean | null;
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
  /** v1.16 P11 — each null ("not recorded") when no site was assessed for it, never 0. */
  plaque_pct: number | null;
  mean_pi: number | null;
  mean_gi: number | null;
  mean_mpi: number | null;
  mean_mbi: number | null;
  recession_sites: number | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** A running mean over the sites assessed for one index. */
interface Tally {
  sum: number;
  count: number;
}

const tally = (): Tally => ({ sum: 0, count: 0 });

const add = (into: Tally, value: number | null | undefined): void => {
  if (value == null) return;
  into.sum += value;
  into.count += 1;
};

const meanOf = (from: Tally): number | null => (from.count > 0 ? round1(from.sum / from.count) : null);

/**
 * P6 — figures over the measured sites: sites of teeth that are not skipped and that have a probing depth.
 * Percentages and means are rounded to one decimal and are null when nothing was measured (mean_cal: when no
 * measured site has a margin).
 * P11 (v1.16) — plaque % (sites with plaque / sites assessed for plaque), mean PI, GI, mPI and mBI over the sites
 * assessed for each (mPI / mBI on implants only) and recession sites (margin > 0) over the sites with a margin, all
 * on teeth that are not skipped, whether or not the site was probed.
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
  const plaque = tally();
  const pi = tally();
  const gi = tally();
  const mpi = tally();
  const mbi = tally();
  const recession = tally();

  for (const tooth of teeth) {
    if (tooth.skipped) continue;
    if ((tooth.mobility ?? 0) >= 1) mobile += 1;
    if (Object.values(tooth.furcation ?? {}).some((grade) => (grade ?? 0) >= 1)) furcation += 1;

    let toothMeasured = false;
    for (const code of SITE_CODES) {
      const site = tooth.sites?.[code];
      if (!site) continue;
      if (site.plaque != null) add(plaque, site.plaque ? 1 : 0);
      add(pi, site.plaque_index);
      add(gi, site.gingival_index);
      if (tooth.implant) {
        add(mpi, site.mpi);
        add(mbi, site.mbi);
      }
      if (site.gingival_margin != null) add(recession, site.gingival_margin > 0 ? 1 : 0);

      if (site.probing_depth == null) continue;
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
    plaque_pct: plaque.count > 0 ? round1((plaque.sum / plaque.count) * 100) : null,
    mean_pi: meanOf(pi),
    mean_gi: meanOf(gi),
    mean_mpi: meanOf(mpi),
    mean_mbi: meanOf(mbi),
    recession_sites: recession.count > 0 ? recession.sum : null,
  };
};

// ---- P10 index sets, P12 recession and Cairo type (v1.16) --------------------------------------------

export type IndexSet = 'plaque' | 'pi_gi' | 'implant_indices' | 'recession';
export const INDEX_SETS: readonly IndexSet[] = ['plaque', 'pi_gi', 'implant_indices', 'recession'];

/** The per-tooth fields of the recession set (P12). */
export const RECESSION_FIELDS = ['phenotype', 'ktw_b', 'ktw_l', 'miller_b', 'miller_l', 'cej_visible_b', 'cej_visible_l', 'step_b', 'step_l'] as const;

/** P10 — the index sets that hold at least one value anywhere in the exam (skipped teeth keep theirs), in list order. */
export const indexSets = (teeth: readonly PerioToothInput[]): IndexSet[] => {
  const held = new Set<IndexSet>();
  for (const tooth of teeth) {
    if (RECESSION_FIELDS.some((field) => tooth[field] != null)) held.add('recession');
    for (const code of SITE_CODES) {
      const site = tooth.sites?.[code];
      if (!site) continue;
      if (site.plaque != null) held.add('plaque');
      if (site.plaque_index != null || site.gingival_index != null) held.add('pi_gi');
      if (site.mpi != null || site.mbi != null) held.add('implant_indices');
    }
  }
  return INDEX_SETS.filter((set) => held.has(set));
};

/** P12 — recession in mm is the gingival margin where it is apical to the CEJ (> 0), else 0; null without a margin. */
export const recessionOf = (gingivalMargin: number | null | undefined): number | null =>
  gingivalMargin == null ? null : Math.max(gingivalMargin, 0);

export type CairoType = 'RT1' | 'RT2' | 'RT3';

/**
 * P12 — Cairo's recession type of one side (Cairo et al. 2011), computed and never stored. It needs an attachment
 * level at the side's three sites and a recession at its middle site. The interproximal attachment level is the
 * larger of the mesial and distal ones: RT1 when it is 0 or less (no interproximal attachment loss), RT2 when it is
 * at most the middle site's, RT3 when it is greater.
 */
export const cairoType = (tooth: Pick<PerioToothInput, 'sites'>, side: PerioSide): CairoType | null => {
  const [mesial, middle, distal] = (side === 'buccal' ? BUCCAL : LINGUAL).map((code) => tooth.sites?.[code]);
  if (!mesial || !middle || !distal) return null;
  if ((middle.gingival_margin ?? 0) <= 0) return null;
  const mid = attachmentLevel(middle.probing_depth, middle.gingival_margin);
  const m = attachmentLevel(mesial.probing_depth, mesial.gingival_margin);
  const d = attachmentLevel(distal.probing_depth, distal.gingival_margin);
  if (mid == null || m == null || d == null) return null;
  const interproximal = Math.max(m, d);
  if (interproximal <= 0) return 'RT1';
  return interproximal <= mid ? 'RT2' : 'RT3';
};

// ---- P9/P22 comparison ------------------------------------------------------------------------------

export type CompareFlag = 'worse' | 'better' | null;
/** v1.16 P22 — the same three-way read as `flag`, with the unflagged case spelled out instead of `null`. */
export type SiteClass = 'improved' | 'stable' | 'worse';

export interface SiteChange {
  tooth_number: number;
  site: SiteCode;
  pd_a: number;
  pd_b: number;
  delta_pd: number;
  cal_a: number | null;
  cal_b: number | null;
  delta_cal: number | null;
  bop_a: boolean;
  bop_b: boolean;
  flag: CompareFlag;
  class: SiteClass;
}

export interface ClosedPocketSite {
  tooth_number: number;
  site: SiteCode;
  pd_a: number;
  pd_b: number;
}

export interface NeedsTreatmentSite {
  tooth_number: number;
  site: SiteCode;
  pd: number;
  bop: boolean;
}

export type SummaryDelta = { [K in keyof PerioSummary]: number | null };

export interface PerioComparison {
  changes: SiteChange[];
  summary_delta: SummaryDelta;
  /** v1.16 P22 — a site now ≤ 4 mm without bleeding that was ≥ 5 mm, or 4 mm with bleeding. */
  closed_pockets: ClosedPocketSite[];
  /** v1.16 P22 — the later exam's sites ≥ 5 mm, then 4 mm with bleeding, deepest first. */
  needs_treatment: NeedsTreatmentSite[];
}

const delta = (a: number | null, b: number | null, decimals: boolean): number | null =>
  a == null || b == null ? null : decimals ? round1(b - a) : b - a;

/**
 * P9/P22 — `a` is the earlier exam, `b` the later. Only sites with a probing depth in both exams, on teeth
 * skipped in neither, are compared. A depth change of 2 mm or more is flagged (`worse` when deeper, `better`
 * when shallower, `class` spells the same three-way read as `improved`/`stable`/`worse`); attachment-level
 * changes are shown but never flagged. A **closed pocket** is a site now ≤ 4 mm without bleeding that was
 * ≥ 5 mm, or 4 mm with bleeding; **sites needing treatment** are the later exam's sites ≥ 5 mm, then 4 mm with
 * bleeding, deepest first. The summary delta is `b - a` of the two (rounded) summaries.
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
      const flag: CompareFlag = change >= 2 ? 'worse' : change <= -2 ? 'better' : null;
      changes.push({
        tooth_number: before.tooth_number,
        site: code,
        pd_a: siteA.probing_depth,
        pd_b: siteB.probing_depth,
        delta_pd: change,
        cal_a: calA,
        cal_b: calB,
        delta_cal: delta(calA, calB, false),
        bop_a: Boolean(siteA.bleeding),
        bop_b: Boolean(siteB.bleeding),
        flag,
        class: flag === 'worse' ? 'worse' : flag === 'better' ? 'improved' : 'stable',
      });
    }
  }

  const closedPockets: ClosedPocketSite[] = changes
    .filter((c) => c.pd_b <= 4 && !c.bop_b && (c.pd_a >= 5 || (c.pd_a === 4 && c.bop_a)))
    .map((c) => ({ tooth_number: c.tooth_number, site: c.site, pd_a: c.pd_a, pd_b: c.pd_b }));

  const needsTreatment: NeedsTreatmentSite[] = changes
    .filter((c) => c.pd_b >= 5 || (c.pd_b === 4 && c.bop_b))
    .map((c) => ({ tooth_number: c.tooth_number, site: c.site, pd: c.pd_b, bop: c.bop_b }))
    .sort((x, y) => y.pd - x.pd);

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
      plaque_pct: delta(sa.plaque_pct, sb.plaque_pct, true),
      mean_pi: delta(sa.mean_pi, sb.mean_pi, true),
      mean_gi: delta(sa.mean_gi, sb.mean_gi, true),
      mean_mpi: delta(sa.mean_mpi, sb.mean_mpi, true),
      mean_mbi: delta(sa.mean_mbi, sb.mean_mbi, true),
      recession_sites: delta(sa.recession_sites, sb.recession_sites, false),
    },
    closed_pockets: closedPockets,
    needs_treatment: needsTreatment,
  };
};
