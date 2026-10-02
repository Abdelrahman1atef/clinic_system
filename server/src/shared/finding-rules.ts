/**
 * Spec §10 rule 21 / §9 rule 22 (v1.16) — the published table that maps a chart condition and its detail to an ICD-10-CM
 * code of the clinical catalogue (021 research R12, data-model A.4). Pure: the dental module runs it over the conditions
 * of the teeth a visit touched, the encounter module resolves the codes to the organisation's active catalogue entries.
 * A caries without ICDAS or radiographic depth gives nothing (unknown depth); a missing tooth gives nothing (the
 * partial-loss codes need the class and the cause — the clinician chooses them); conditions without a code
 * (peri-implant disease, fractures, …) give nothing. Checked by reference cases in tests/dental-depth/finding-rules.test.ts.
 */
import type { SurfaceDetail } from './dental-rules';

/** What a rule reads of a tooth condition (a row of `tooth_conditions`). */
export interface FindingRuleCondition {
  condition: string;
  detail?: string | null;
  lesion_type?: string | null;
  /** `caries` only: `{ <surface>: { icdas, radiographic_depth } }`. */
  surface_details?: unknown;
}

export interface FindingRule {
  /** Stored with a dismissal (`finding_suggestion_dismissals.rule_key`, at most 40 characters). */
  key: string;
  /** ICD-10-CM code of the catalogue (`clinical_catalog_items.code`, code system `icd10_cm`). */
  code: string;
  /** The finding kind it suggests — every code of the table is a diagnosis (it decides the grant that adds or dismisses it). */
  kind: 'diagnosis';
  matches: (condition: FindingRuleCondition) => boolean;
}

/** A caries surface's depth class: dentine (ICDAS 3–6 or D1–D3), else enamel (ICDAS 1–2 or E1–E2), else unknown — the
 * deeper reading wins. */
export type CariesDepth = 'enamel' | 'dentine';

export const cariesDepthOf = (entry: SurfaceDetail | null | undefined): CariesDepth | null => {
  const icdas = entry?.icdas;
  const depth = entry?.radiographic_depth;
  if ((icdas != null && icdas >= 3) || depth === 'D1' || depth === 'D2' || depth === 'D3') return 'dentine';
  if (icdas === 1 || icdas === 2 || depth === 'E1' || depth === 'E2') return 'enamel';
  return null;
};

/** The pit-and-fissure surface (K02.5x); the others are smooth surfaces (K02.6x). */
const PIT_SURFACES = ['O'];
const SMOOTH_SURFACES = ['M', 'D', 'B', 'L', 'I'];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The deepest class over the recorded surfaces of one group; null when none of them has a depth. */
const deepestOn = (condition: FindingRuleCondition, surfaces: readonly string[]): CariesDepth | null => {
  if (condition.condition !== 'caries' || !isObject(condition.surface_details)) return null;
  let deepest: CariesDepth | null = null;
  for (const surface of surfaces) {
    const entry = condition.surface_details[surface];
    const depth = isObject(entry) ? cariesDepthOf(entry as SurfaceDetail) : null;
    if (depth === 'dentine') return 'dentine';
    if (depth === 'enamel') deepest = 'enamel';
  }
  return deepest;
};

const caries = (key: string, code: string, surfaces: readonly string[], depth: CariesDepth): FindingRule => ({
  key, code, kind: 'diagnosis', matches: (c) => deepestOn(c, surfaces) === depth,
});

const typed = (key: string, code: string, condition: string, extra: (c: FindingRuleCondition) => boolean = () => true): FindingRule => ({
  key, code, kind: 'diagnosis', matches: (c) => c.condition === condition && extra(c),
});

const withDetail = (detail: string) => (c: FindingRuleCondition) => c.detail === detail;

/** Data-model A.4, in table order. */
export const FINDING_RULES: readonly FindingRule[] = [
  caries('caries_enamel_pit', 'K02.51', PIT_SURFACES, 'enamel'),
  caries('caries_enamel_smooth', 'K02.61', SMOOTH_SURFACES, 'enamel'),
  caries('caries_dentin_pit', 'K02.52', PIT_SURFACES, 'dentine'),
  caries('caries_dentin_smooth', 'K02.62', SMOOTH_SURFACES, 'dentine'),
  typed('root_caries', 'K02.7', 'root_caries'),
  typed('pulpitis_reversible', 'K04.01', 'pulpitis', withDetail('reversible')),
  typed('pulpitis_irreversible', 'K04.02', 'pulpitis', withDetail('irreversible')),
  typed('pulp_necrosis', 'K04.1', 'pulp_necrosis'),
  typed('apical_symptomatic', 'K04.4', 'periapical_lesion', withDetail('symptomatic_apical_periodontitis')),
  typed('apical_asymptomatic', 'K04.5', 'periapical_lesion', withDetail('asymptomatic_apical_periodontitis')),
  typed('radicular_cyst', 'K04.8', 'periapical_lesion', (c) => c.lesion_type === 'cyst'),
  typed('abscess_acute', 'K04.7', 'abscess', withDetail('acute_apical')),
  typed('abscess_chronic', 'K04.6', 'abscess', withDetail('chronic_apical')),
  typed('attrition', 'K03.0', 'attrition'),
  typed('abrasion', 'K03.1', 'abrasion'),
  typed('erosion', 'K03.2', 'erosion'),
  typed('resorption', 'K03.3', 'resorption'),
  typed('calculus', 'K03.6', 'calculus'),
  typed('retained_root', 'K08.3', 'retained_root'),
];

export const FINDING_RULE_KEYS: readonly string[] = FINDING_RULES.map((rule) => rule.key);

export const findingRuleOf = (key: string): FindingRule | undefined => FINDING_RULES.find((rule) => rule.key === key);

/** The rules a condition matches on a tooth, in table order — none on a missing tooth. */
export const findingRulesFor = (condition: FindingRuleCondition, tooth: { status: string }): FindingRule[] =>
  tooth.status === 'missing' ? [] : FINDING_RULES.filter((rule) => rule.matches(condition));
