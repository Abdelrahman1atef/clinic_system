/**
 * MVP v1.16 §10 rules P19-P20 (021 research R22) — the 2018 periodontal classification (diagnosis, stage, extent,
 * grade) and the Ramseier et al. 2019 recall interval, as pure functions over one exam's tooth readings.
 * No imports beyond `./perio` (types + `attachmentLevel`) and `./perio-anatomy` (bone-loss estimate); no I/O.
 * There is no client mirror: the assessment is computed only on the server, at exam completion and on every
 * `PUT /perio-exams/:id/assessment` (research R22) — tested against `tests/fixtures/perio-assessment-reference.json`.
 *
 * Sources: Tonetti, Greenwell & Kornman, J Clin Periodontol 2018;45 Suppl 20:S149-S161 (staging/grading);
 * Papapanou et al. 2018 S162-S170 (case definition); Chapple et al. 2018 S68-S77 (health/gingivitis);
 * Ramseier et al., J Clin Periodontol 2019;46(2):218-230, and perio-tools' published interval table/modifiers.
 */

import { attachmentLevel, SITE_CODES, type PerioToothInput, type SiteCode } from './perio';
import { rootLengthFor } from './perio-anatomy';

export type PerioDiagnosisValue = 'health' | 'gingivitis' | 'periodontitis';
export type PerioStageValue = 'stage_1' | 'stage_2' | 'stage_3' | 'stage_4';
export type PerioExtentValue = 'localized' | 'generalized' | 'molar_incisor';
export type PerioGradeValue = 'grade_a' | 'grade_b' | 'grade_c';
export type SmokingStatusValue = 'none' | 'under_10' | 'ten_or_more';
export type DiabetesStatusValue = 'none' | 'hba1c_under_7' | 'hba1c_7_or_more';

export interface RiskFactors {
  smoking?: SmokingStatusValue | null;
  diabetes?: DiabetesStatusValue | null;
  hba1c?: number | null;
}

export interface AssessOptions {
  ageYears?: number | null;
  risk?: RiskFactors;
  /** Radiographic bone loss %, when the clinic has entered it; otherwise estimated from the worst CAL. */
  boneLossPct?: number | null;
  teethLostPerio?: number | null;
}

export interface AssessReason {
  field: 'diagnosis' | 'stage' | 'extent' | 'grade' | 'recall_interval_months';
  rule: string;
  values?: Record<string, number | string | null>;
}

export interface AssessResult {
  diagnosis: PerioDiagnosisValue | null;
  stage: PerioStageValue | null;
  extent: PerioExtentValue | null;
  grade: PerioGradeValue | null;
  recall_interval_months: 3 | 4 | 6 | 9 | 12;
  reasons: AssessReason[];
  missing: string[];
}

const MOLARS = new Set([1, 2, 3, 14, 15, 16, 17, 18, 19, 30, 31, 32]);
const INCISORS = new Set([7, 8, 9, 10, 23, 24, 25, 26]);
const INTERDENTAL: readonly SiteCode[] = ['mb', 'db', 'ml', 'dl'];
const MIDFACIAL: readonly SiteCode[] = ['b', 'l'];

/** The minimum number of probed teeth needed before a diagnosis/stage is suggested at all. */
const MIN_MEASURED_TEETH = 6;

interface ToothFigures {
  tooth: number;
  present: boolean;
  measured: boolean;
  interdentalCal: number | null;
  midfacialQualifies: boolean; // AL >= 3mm with PD > 3mm at a midfacial site
  maxPd: number | null;
  maxFurcation: number;
  mobility: number;
  measuredSites: number;
  bleedingSites: number;
  /** Audit CLN-05 (D12): measured sites whose bleeding was entered (yes or no) - null / undefined is *not recorded*. */
  bleedingRecordedSites: number;
  ge4Sites: number;
  ge5Sites: number;
  ge6Sites: number;
}

const toothFigures = (tooth: PerioToothInput): ToothFigures => {
  const present = !tooth.skipped;
  let measured = false;
  let interdentalCal: number | null = null;
  let midfacialQualifies = false;
  let maxPd: number | null = null;
  let measuredSites = 0;
  let bleedingSites = 0;
  let bleedingRecordedSites = 0;
  let ge4Sites = 0;
  let ge5Sites = 0;
  let ge6Sites = 0;

  for (const code of SITE_CODES) {
    const site = tooth.sites?.[code];
    if (!site || site.probing_depth == null) continue;
    measured = true;
    measuredSites += 1;
    maxPd = maxPd == null ? site.probing_depth : Math.max(maxPd, site.probing_depth);
    if (site.bleeding) bleedingSites += 1;
    if (site.bleeding === true || site.bleeding === false) bleedingRecordedSites += 1;
    if (site.probing_depth >= 4) ge4Sites += 1;
    if (site.probing_depth >= 5) ge5Sites += 1;
    if (site.probing_depth >= 6) ge6Sites += 1;
    const cal = attachmentLevel(site.probing_depth, site.gingival_margin);
    if (cal == null) continue;
    if (INTERDENTAL.includes(code)) {
      interdentalCal = interdentalCal == null ? cal : Math.max(interdentalCal, cal);
    } else if (MIDFACIAL.includes(code)) {
      if (cal >= 3 && site.probing_depth > 3) midfacialQualifies = true;
    }
  }

  const furcationValues = Object.values(tooth.furcation ?? {}).map((v) => v ?? 0);
  const maxFurcation = furcationValues.length > 0 ? Math.max(...furcationValues) : 0;

  return {
    tooth: tooth.tooth_number,
    present,
    measured,
    interdentalCal,
    midfacialQualifies,
    maxPd,
    maxFurcation,
    mobility: tooth.mobility ?? 0,
    measuredSites,
    bleedingSites,
    bleedingRecordedSites,
    ge4Sites,
    ge5Sites,
    ge6Sites,
  };
};

const STAGE_ORDER: PerioStageValue[] = ['stage_1', 'stage_2', 'stage_3', 'stage_4'];
const maxStage = (a: PerioStageValue, b: PerioStageValue): PerioStageValue =>
  STAGE_ORDER.indexOf(a) >= STAGE_ORDER.indexOf(b) ? a : b;

/** P19 — suggest diagnosis/stage/extent and, inside {@link assess}, grade and recall. */
export const assess = (teeth: readonly PerioToothInput[], options: AssessOptions = {}): AssessResult => {
  const reasons: AssessReason[] = [];
  const missing: string[] = [];
  const figures = teeth.map(toothFigures).filter((f) => f.present);
  const measuredCount = figures.filter((f) => f.measured).length;
  const presentCount = figures.length;
  const recallFigures = recallSummary(figures);
  const maxFurcationForRecall = Math.max(0, ...figures.map((f) => f.maxFurcation), 0);

  if (measuredCount < MIN_MEASURED_TEETH) {
    missing.push('measured_teeth');
    const recall = suggestRecall(recallFigures, options.risk ?? {}, maxFurcationForRecall);
    return { diagnosis: null, stage: null, extent: null, grade: null, recall_interval_months: recall, reasons, missing };
  }

  // Case definition (Papapanou 2018): interdental CAL "detectable" at >= 2 mm counts as loss at a tooth.
  const interdentalLossTeeth = figures.filter((f) => (f.interdentalCal ?? 0) >= 2);
  const midfacialQualifyingTeeth = figures.filter((f) => f.midfacialQualifies);
  const isPeriodontitis = interdentalLossTeeth.length >= 2 || midfacialQualifyingTeeth.length >= 2;

  const bopPct = recallFigures.bop_pct;
  // Audit CLN-05 (D12, 2017 AAP/EFP): health and gingivitis rest on bleeding, so they are suggested only when bleeding was recorded
  // (yes or no) on every probed site - an unrecorded bleeding is not "no bleeding".
  const measuredSitesTotal = figures.reduce((sum, f) => sum + f.measuredSites, 0);
  const bleedingRecorded = measuredSitesTotal > 0 && figures.reduce((sum, f) => sum + f.bleedingRecordedSites, 0) === measuredSitesTotal;
  const maxPdOverall = Math.max(0, ...figures.map((f) => f.maxPd ?? 0));

  let diagnosis: PerioDiagnosisValue | null;
  if (isPeriodontitis) {
    diagnosis = 'periodontitis';
    reasons.push({ field: 'diagnosis', rule: 'P19.case_definition', values: { interdental_teeth: interdentalLossTeeth.length, midfacial_teeth: midfacialQualifyingTeeth.length } });
  } else if (bleedingRecorded && bopPct != null && bopPct >= 10 && maxPdOverall <= 3) {
    diagnosis = 'gingivitis';
    reasons.push({ field: 'diagnosis', rule: 'P19.gingivitis', values: { bop_pct: bopPct } });
  } else if (bleedingRecorded && bopPct != null && bopPct < 10 && maxPdOverall <= 3) {
    diagnosis = 'health';
    reasons.push({ field: 'diagnosis', rule: 'P19.health', values: { bop_pct: bopPct } });
  } else {
    // Audit 2026-10-19 (A5-01, P19): health needs bleeding < 10 % *and* no site > 3 mm. A deeper pocket that the case
    // definition could not judge (no gingival margin, so no attachment level) or bleeding not recorded used to fall
    // through to "health" — now nothing is suggested and the missing input is named.
    diagnosis = null;
    if (!bleedingRecorded) missing.push('bleeding');
    if (maxPdOverall > 3 && figures.some((f) => (f.maxPd ?? 0) > 3 && f.interdentalCal == null)) missing.push('gingival_margin');
    reasons.push({ field: 'diagnosis', rule: 'P19.undetermined', values: { bop_pct: bopPct, max_pd: maxPdOverall } });
  }

  if (diagnosis !== 'periodontitis') {
    const extent: PerioExtentValue | null = diagnosis === null || bopPct == null ? null : bopPct > 30 ? 'generalized' : 'localized';
    const recall = suggestRecall(recallFigures, options.risk ?? {}, maxFurcationForRecall);
    return { diagnosis, stage: null, extent, grade: null, recall_interval_months: recall, reasons, missing };
  }

  // Stage - worst interdental CAL across present teeth.
  const worst = figures.reduce<{ tooth: number; cal: number } | null>((best, f) => {
    if (f.interdentalCal == null) return best;
    return !best || f.interdentalCal > best.cal ? { tooth: f.tooth, cal: f.interdentalCal } : best;
  }, null);

  let stage: PerioStageValue = 'stage_1';
  if (worst) {
    stage = worst.cal >= 5 ? 'stage_3' : worst.cal >= 3 ? 'stage_2' : 'stage_1';
    reasons.push({ field: 'stage', rule: 'P19.cal', values: { worst_cal: worst.cal, tooth: worst.tooth } });
  }

  let boneLossPct = options.boneLossPct ?? null;
  if (boneLossPct == null && worst) {
    boneLossPct = Math.round((worst.cal / rootLengthFor(worst.tooth)) * 1000) / 10;
    reasons.push({ field: 'stage', rule: 'P19.bone_loss_estimated', values: { bone_loss_pct: boneLossPct } });
  }
  if (boneLossPct != null) {
    const boneStage: PerioStageValue = boneLossPct > 33 ? 'stage_3' : boneLossPct >= 15 ? 'stage_2' : 'stage_1';
    stage = maxStage(stage, boneStage);
  }

  const teethLostPerio = options.teethLostPerio ?? 0;
  if (teethLostPerio >= 5) {
    stage = maxStage(stage, 'stage_4');
    reasons.push({ field: 'stage', rule: 'P19.teeth_lost', values: { teeth_lost_perio: teethLostPerio } });
  } else if (teethLostPerio >= 1) {
    stage = maxStage(stage, 'stage_3');
    reasons.push({ field: 'stage', rule: 'P19.teeth_lost', values: { teeth_lost_perio: teethLostPerio } });
  }

  const maxFurcationOverall = Math.max(0, ...figures.map((f) => f.maxFurcation));
  if (maxPdOverall >= 6 || maxFurcationOverall >= 2) {
    stage = maxStage(stage, 'stage_3');
    reasons.push({ field: 'stage', rule: 'P19.complexity_iii', values: { max_pd: maxPdOverall, max_furcation: maxFurcationOverall } });
  }
  const maxMobility = Math.max(0, ...figures.map((f) => f.mobility));
  if (maxMobility >= 2 || presentCount < 20) {
    stage = maxStage(stage, 'stage_4');
    reasons.push({ field: 'stage', rule: 'P19.complexity_iv', values: { max_mobility: maxMobility, present_teeth: presentCount } });
  }

  // Extent.
  const involvedTeeth = new Set(interdentalLossTeeth.map((f) => f.tooth).concat(midfacialQualifyingTeeth.map((f) => f.tooth)));
  const onlyMolarsAndIncisors = Array.from(involvedTeeth).every((t) => MOLARS.has(t) || INCISORS.has(t));
  const involvedPct = presentCount > 0 ? (involvedTeeth.size / presentCount) * 100 : 0;
  const extent: PerioExtentValue = onlyMolarsAndIncisors && involvedTeeth.size > 0 ? 'molar_incisor' : involvedPct < 30 ? 'localized' : 'generalized';
  reasons.push({ field: 'extent', rule: 'P19.extent', values: { involved_pct: Math.round(involvedPct * 10) / 10 } });

  // Grade.
  const { grade, gradeReasons, gradeMissing } = gradeOf(boneLossPct, options.ageYears ?? null, options.risk ?? {});
  reasons.push(...gradeReasons);
  missing.push(...gradeMissing);

  const recall = suggestRecall(recallFigures, options.risk ?? {}, maxFurcationOverall);

  return { diagnosis, stage, extent, grade, recall_interval_months: recall, reasons, missing };
};

const gradeOf = (
  boneLossPct: number | null,
  ageYears: number | null,
  risk: RiskFactors,
): { grade: PerioGradeValue; gradeReasons: AssessReason[]; gradeMissing: string[] } => {
  const gradeReasons: AssessReason[] = [];
  const gradeMissing: string[] = [];
  let grade: PerioGradeValue = 'grade_b';

  if (boneLossPct != null && ageYears != null && ageYears > 0) {
    const ratio = boneLossPct / ageYears;
    grade = ratio < 0.25 ? 'grade_a' : ratio > 1.0 ? 'grade_c' : 'grade_b';
    gradeReasons.push({ field: 'grade', rule: 'P19.ratio', values: { bone_loss_pct: boneLossPct, age_years: ageYears, ratio: Math.round(ratio * 1000) / 1000 } });
  } else {
    gradeMissing.push('grade_bone_loss_or_age');
    gradeReasons.push({ field: 'grade', rule: 'P19.grade_missing_bone_loss_or_age' });
  }

  const highRisk = risk.smoking === 'ten_or_more' || risk.diabetes === 'hba1c_7_or_more';
  const modestRisk = risk.smoking === 'under_10' || risk.diabetes === 'hba1c_under_7';
  if (highRisk) {
    grade = 'grade_c';
    gradeReasons.push({ field: 'grade', rule: 'P19.risk_high', values: { smoking: risk.smoking ?? null, diabetes: risk.diabetes ?? null } });
  } else if (modestRisk && grade === 'grade_a') {
    grade = 'grade_b';
    gradeReasons.push({ field: 'grade', rule: 'P19.risk_modest', values: { smoking: risk.smoking ?? null, diabetes: risk.diabetes ?? null } });
  }

  return { grade, gradeReasons, gradeMissing };
};

export interface RecallSummary {
  bop_pct: number | null;
  pct_ge4: number;
  pct_ge5: number;
  pct_ge6: number;
}

const recallSummary = (figures: readonly ToothFigures[]): RecallSummary => {
  // P20: the percentages' denominator is present natural teeth x 6, not just the measured sites.
  const presentSitesTotal = figures.length * 6;
  let measuredSites = 0;
  let bleeding = 0;
  let ge4 = 0;
  let ge5 = 0;
  let ge6 = 0;
  for (const f of figures) {
    measuredSites += f.measuredSites;
    bleeding += f.bleedingSites;
    ge4 += f.ge4Sites;
    ge5 += f.ge5Sites;
    ge6 += f.ge6Sites;
  }
  const pct = (count: number): number => (presentSitesTotal > 0 ? Math.round((count / presentSitesTotal) * 1000) / 10 : 0);
  return {
    bop_pct: measuredSites > 0 ? Math.round((bleeding / measuredSites) * 1000) / 10 : null,
    pct_ge4: pct(ge4),
    pct_ge5: pct(ge5),
    pct_ge6: pct(ge6),
  };
};

/** P20 - interval table: for each column, the longest interval whose limit is met; result = the shortest of the three. */
const INTERVAL_TABLE: { months: 3 | 4 | 6 | 9 | 12; ge4: number; ge5: number; ge6: number }[] = [
  { months: 3, ge4: 30, ge5: 20, ge6: 4 },
  { months: 4, ge4: 20, ge5: 10, ge6: 3 },
  { months: 6, ge4: 20, ge5: 6, ge6: 2 },
  { months: 9, ge4: 10, ge5: 4, ge6: 1 },
  { months: 12, ge4: 10, ge5: 2, ge6: 1 },
];

const longestIntervalFor = (pct: number, limitKey: 'ge4' | 'ge5' | 'ge6'): 3 | 4 | 6 | 9 | 12 => {
  let chosen: 3 | 4 | 6 | 9 | 12 = 3;
  for (const row of INTERVAL_TABLE) {
    if (pct <= row[limitKey]) chosen = row.months;
  }
  return chosen;
};

const STEP_DOWN: Record<number, 3 | 4 | 6 | 9 | 12> = { 12: 9, 9: 6, 6: 4, 4: 3, 3: 3 };

/** P20 - the suggested recall interval from site percentages, bleeding and risk factors. Never under 3 months. */
export const suggestRecall = (summary: RecallSummary, risk: RiskFactors, maxFurcation: number): 3 | 4 | 6 | 9 | 12 => {
  const byGe4 = longestIntervalFor(summary.pct_ge4, 'ge4');
  const byGe5 = longestIntervalFor(summary.pct_ge5, 'ge5');
  const byGe6 = longestIntervalFor(summary.pct_ge6, 'ge6');
  let months = Math.min(byGe4, byGe5, byGe6) as 3 | 4 | 6 | 9 | 12;

  const bop = summary.bop_pct ?? 0;
  const isSmoker = risk.smoking === 'under_10' || risk.smoking === 'ten_or_more';
  const isDiabetic = risk.diabetes === 'hba1c_under_7' || risk.diabetes === 'hba1c_7_or_more';
  const bleedingTrigger = isSmoker ? bop > 16 : bop > 23;
  const shorten = isSmoker || isDiabetic || maxFurcation >= 2 || bleedingTrigger;
  if (shorten) months = STEP_DOWN[months];

  return months;
};
