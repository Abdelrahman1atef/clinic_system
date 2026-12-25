/**
 * Spec §10 (v1.16) — the dental chart's rule tables as data and pure functions (021 research R13, data-model A.1–A.3):
 * condition detail per type (rule 14), peri-implant conditions (rule 16), materials per kind and kind × tooth state
 * (rule 15), covered teeth, tooth-record fields (rules 17–18 notes) and the contradiction warnings (rule 19).
 * Mirrored line by line in `client/src/components/dental/rules.ts`; both sides are tested against
 * `tests/fixtures/dental-rules-reference.json`. Every refusal is a `{ field, key }` the service turns into a 422.
 */
import { TEETH, surfacesFor } from './teeth';

// ---- vocabularies (the database enums of migration chart_depth) --------------------------------------------------

export const CONDITION_DETAILS = [
  'reversible', 'irreversible', 'symptomatic_apical_periodontitis', 'asymptomatic_apical_periodontitis', 'condensing_osteitis',
  'acute_apical', 'chronic_apical', 'internal', 'external_cervical', 'tetracycline', 'fluorosis', 'non_vital', 'extrinsic',
  'other_cause', 'active', 'arrested', 'active_cavitated', 'marginal', 'fracture', 'wear',
] as const;
export type ConditionDetail = (typeof CONDITION_DETAILS)[number];

export const LESION_TYPES = ['granuloma', 'cyst', 'abscess'] as const;
export type LesionType = (typeof LESION_TYPES)[number];

export const ICDAS_CODES = [0, 1, 2, 3, 4, 5, 6] as const;
export const RADIOGRAPHIC_DEPTHS = ['E1', 'E2', 'D1', 'D2', 'D3'] as const;
export type RadiographicDepth = (typeof RADIOGRAPHIC_DEPTHS)[number];

export const DENTAL_MATERIALS = [
  'amalgam', 'composite', 'glass_ionomer', 'temporary', 'lithium_disilicate', 'gold', 'zirconia', 'metal', 'metal_ceramic',
  'telescopic', 'fibre', 'acrylic', 'metal_framework',
] as const;
export type DentalMaterial = (typeof DENTAL_MATERIALS)[number];

export const MISSING_DETAILS = ['fresh_socket', 'closed_gap'] as const;
export const ORTHO_APPLIANCES = ['bracket', 'band'] as const;
export const ORTHO_DRIFTS = ['mesial', 'distal'] as const;
export const ORTHO_VERTICALS = ['extrusion', 'intrusion'] as const;

/** One refused field: the request field (dotted inside an object) and the translation key of the reason. */
export interface RuleFailure {
  field: string;
  key: string;
  params?: Record<string, string | number>;
  /** The tooth the refusal is about: the covered tooth that refuses the kind, else the procedure's tooth. */
  tooth_number?: number;
}

const has = (list: readonly (string | number)[], value: unknown): boolean => (typeof value === 'string' || typeof value === 'number') && list.includes(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);

// ---- A.1 condition detail (rules 14, 16) --------------------------------------------------------------------------

/** The `detail` values each condition type allows; every other type takes none. */
export const DETAILS_BY_CONDITION: Readonly<Record<string, readonly ConditionDetail[]>> = {
  pulpitis: ['reversible', 'irreversible'],
  periapical_lesion: ['symptomatic_apical_periodontitis', 'asymptomatic_apical_periodontitis', 'condensing_osteitis'],
  abscess: ['acute_apical', 'chronic_apical'],
  resorption: ['internal', 'external_cervical'],
  discoloration: ['tetracycline', 'fluorosis', 'non_vital', 'extrinsic', 'other_cause'],
  root_caries: ['active', 'arrested', 'active_cavitated'],
  filling_defect: ['marginal', 'fracture', 'wear'],
};

/** Only a periapical lesion has a lesion type. */
export const LESION_TYPE_CONDITIONS = ['periapical_lesion'] as const;
/** Per-surface ICDAS / radiographic depth, `secondary` and `under_crown` belong to caries only. */
export const CARIES_DETAIL_CONDITIONS = ['caries'] as const;
/** A filling defect names the surfaces it is on. */
export const SURFACES_REQUIRED_CONDITIONS = ['filling_defect'] as const;
/** An open contact is mesial or distal (at least one). */
export const OPEN_CONTACT_SURFACES = ['M', 'D'] as const;
/** Peri-implant conditions only on a tooth whose status is `implant` (rule 16). */
export const IMPLANT_CONDITIONS = ['peri_implant_mucositis', 'peri_implantitis'] as const;

export const detailsFor = (condition: string): readonly ConditionDetail[] => own(DETAILS_BY_CONDITION, condition) ?? [];

export interface SurfaceDetail {
  icdas?: number | null;
  radiographic_depth?: RadiographicDepth | null;
}
export type SurfaceDetails = Partial<Record<string, SurfaceDetail>>;

export interface ConditionDetailInput {
  condition: string;
  /** The condition's surfaces; empty = the whole tooth. */
  surfaces: readonly string[];
  detail?: string | null;
  lesion_type?: string | null;
  surface_details?: unknown;
  secondary?: boolean | null;
  under_crown?: boolean | null;
}

/**
 * The per-surface caries detail: an object keyed by surface. A key must be a surface of the tooth and, when the
 * condition lists surfaces, one of them (a whole-tooth condition covers every surface of the tooth); each entry
 * carries `icdas` 0–6 and/or `radiographic_depth` E1/E2/D1/D2/D3, nothing else.
 */
export const surfaceDetailFailures = (value: unknown, surfaces: readonly string[], toothNumber: number): RuleFailure[] => {
  if (!isObject(value)) return [{ field: 'surface_details', key: 'dental.surface_detail_invalid' }];
  const anatomy = surfacesFor(toothNumber);
  const failures: RuleFailure[] = [];
  for (const [surface, entry] of Object.entries(value)) {
    const field = `surface_details.${surface}`;
    if (!has(anatomy, surface)) {
      failures.push({ field, key: 'dental.surface_detail_not_on_tooth' });
      continue;
    }
    if (surfaces.length > 0 && !surfaces.includes(surface)) {
      failures.push({ field, key: 'dental.surface_detail_outside_surfaces' });
      continue;
    }
    if (!isObject(entry) || Object.keys(entry).some((k) => k !== 'icdas' && k !== 'radiographic_depth')) {
      failures.push({ field, key: 'dental.surface_detail_invalid' });
      continue;
    }
    if (entry.icdas != null && !has(ICDAS_CODES, entry.icdas)) failures.push({ field: `${field}.icdas`, key: 'dental.icdas_invalid' });
    if (entry.radiographic_depth != null && !has(RADIOGRAPHIC_DEPTHS, entry.radiographic_depth)) {
      failures.push({ field: `${field}.radiographic_depth`, key: 'dental.depth_invalid' });
    }
  }
  return failures;
};

/** Rule 14 (table A.1) and rule 16: every field of a condition that does not fit its type, its surfaces or the tooth. */
export const conditionFailures = (input: ConditionDetailInput, tooth: { tooth_number: number; status: string }): RuleFailure[] => {
  const failures: RuleFailure[] = [];
  const { condition, surfaces } = input;
  const caries = has(CARIES_DETAIL_CONDITIONS, condition);
  if (input.detail != null && !has(detailsFor(condition), input.detail)) failures.push({ field: 'detail', key: 'dental.detail_not_allowed' });
  if (input.lesion_type != null && (!has(LESION_TYPE_CONDITIONS, condition) || !has(LESION_TYPES, input.lesion_type))) {
    failures.push({ field: 'lesion_type', key: 'dental.lesion_type_not_allowed' });
  }
  if (input.surface_details != null) {
    if (!caries) failures.push({ field: 'surface_details', key: 'dental.caries_detail_only' });
    else failures.push(...surfaceDetailFailures(input.surface_details, surfaces, tooth.tooth_number));
  }
  if (input.secondary === true && !caries) failures.push({ field: 'secondary', key: 'dental.caries_detail_only' });
  if (input.under_crown === true && !caries) failures.push({ field: 'under_crown', key: 'dental.caries_detail_only' });
  if (has(SURFACES_REQUIRED_CONDITIONS, condition) && surfaces.length === 0) failures.push({ field: 'surfaces', key: 'dental.surfaces_required' });
  if (condition === 'open_contact' && (surfaces.length === 0 || surfaces.some((s) => !has(OPEN_CONTACT_SURFACES, s)))) {
    failures.push({ field: 'surfaces', key: 'dental.open_contact_surfaces' });
  }
  if (has(IMPLANT_CONDITIONS, condition) && tooth.status !== 'implant') failures.push({ field: 'condition', key: 'dental.peri_implant_requires_implant' });
  return failures;
};

/** The stored form of valid surface details: known keys only, empty entries dropped, surfaces in M O D B L I order;
 * `null` when nothing is left. */
export const normaliseSurfaceDetails = (value: unknown): SurfaceDetails | null => {
  if (!isObject(value)) return null;
  const out: SurfaceDetails = {};
  for (const surface of ['M', 'O', 'D', 'B', 'L', 'I']) {
    const entry = value[surface];
    if (!isObject(entry)) continue;
    const kept: SurfaceDetail = {};
    if (entry.icdas != null) kept.icdas = entry.icdas as number;
    if (entry.radiographic_depth != null) kept.radiographic_depth = entry.radiographic_depth as RadiographicDepth;
    if (Object.keys(kept).length > 0) out[surface] = kept;
  }
  return Object.keys(out).length > 0 ? out : null;
};

/** Surface details kept after the condition's surfaces change: entries of surfaces it no longer covers are dropped. */
export const pruneSurfaceDetails = (value: unknown, surfaces: readonly string[]): SurfaceDetails | null => {
  const details = normaliseSurfaceDetails(value);
  if (!details || surfaces.length === 0) return details;
  return normaliseSurfaceDetails(Object.fromEntries(Object.entries(details).filter(([surface]) => surfaces.includes(surface))));
};

/**
 * MVP §10 v1.16 drawing additions: the caries fill gets stronger with depth. ICDAS 1–2 / 3–4 / 5–6 and E1–E2 / D1 /
 * D2–D3 are steps 1 / 2 / 3; the deeper of the two wins; 0 = no depth recorded (or ICDAS 0, sound).
 */
export const depthStep = (entry: SurfaceDetail | null | undefined): 0 | 1 | 2 | 3 => {
  const icdas = entry?.icdas;
  const byIcdas = icdas == null ? 0 : icdas >= 5 ? 3 : icdas >= 3 ? 2 : icdas >= 1 ? 1 : 0;
  const depth = entry?.radiographic_depth;
  const byDepth = depth == null ? 0 : depth === 'D2' || depth === 'D3' ? 3 : depth === 'D1' ? 2 : 1;
  return Math.max(byIcdas, byDepth) as 0 | 1 | 2 | 3;
};

// ---- A.2 materials per kind (rule 15) -----------------------------------------------------------------------------

const INDIRECT_MATERIALS: readonly DentalMaterial[] = ['lithium_disilicate', 'gold', 'composite', 'zirconia', 'metal', 'metal_ceramic', 'telescopic', 'temporary'];
const DENTURE_MATERIALS: readonly DentalMaterial[] = ['acrylic', 'metal_framework'];

/** The `material_code` values each kind allows; every other kind takes none (free-text `material` only for `other`). */
export const MATERIALS_BY_KIND: Readonly<Record<string, readonly DentalMaterial[]>> = {
  filling: ['amalgam', 'composite', 'glass_ionomer', 'temporary'],
  inlay_onlay: ['lithium_disilicate', 'gold', 'composite', 'zirconia', 'metal', 'metal_ceramic', 'temporary'],
  crown: INDIRECT_MATERIALS,
  bridge_abutment: INDIRECT_MATERIALS,
  bridge_pontic: INDIRECT_MATERIALS,
  veneer: ['lithium_disilicate', 'composite', 'zirconia', 'temporary'],
  post_core: ['fibre', 'metal'],
  removable_partial_denture: DENTURE_MATERIALS,
  removable_full_denture: DENTURE_MATERIALS,
  locator_overdenture: DENTURE_MATERIALS,
  bar_overdenture: DENTURE_MATERIALS,
};

/** A parapulpal pin belongs to a filling. */
export const PARAPULPAL_PIN_KINDS = ['filling'] as const;
/** The free-text `material` is offered for `other` only (rows recorded before v1.16 keep theirs, read-only). */
export const FREE_TEXT_MATERIAL_KINDS = ['other'] as const;

export const materialsFor = (kind: string): readonly DentalMaterial[] => own(MATERIALS_BY_KIND, kind) ?? [];

// ---- A.3 kind × tooth state (rule 15), covered teeth -------------------------------------------------------------

/** Work a tooth with status `implant` accepts. */
export const KINDS_ON_IMPLANT = [
  'crown', 'bridge_abutment', 'healing_abutment', 'locator_attachment', 'bar_attachment', 'locator_overdenture', 'bar_overdenture', 'scaling', 'other',
] as const;
/** Work a `missing` tooth accepts. */
export const KINDS_ON_MISSING = ['bridge_pontic', 'removable_partial_denture', 'removable_full_denture', 'implant', 'other'] as const;
/**
 * Rule 19 names "a filling or root canal on a missing tooth" a contradiction that saves with a warning; it is not one
 * of rule 15's refusals (quickstart walk 6), so a missing tooth accepts these too and the save warns. An extraction
 * recorded after the chart already shows the tooth missing (010 rule 8) is the same kind of contradiction.
 */
export const WARNED_ON_MISSING = ['filling', 'root_canal', 'extraction'] as const;
/** Work a tooth with an open `retained_root` condition accepts. */
export const KINDS_ON_RETAINED_ROOT = ['extraction', 'post_core', 'other'] as const;
/** Work that belongs on an implant only. */
export const IMPLANT_ONLY_KINDS = ['healing_abutment', 'locator_attachment', 'bar_attachment'] as const;
/** Removable work: dentures and overdentures. */
export const REMOVABLE_KINDS = ['removable_partial_denture', 'removable_full_denture', 'locator_overdenture', 'bar_overdenture'] as const;
/** Work that spans several teeth of one arch (`covered_teeth`): the removable kinds and the bar. */
export const COVERED_TEETH_KINDS = [...REMOVABLE_KINDS, 'bar_attachment'] as const;
/** Spanning work held by implants: an implant must be among its covered teeth. */
export const IMPLANT_RETAINED_KINDS = ['locator_overdenture', 'bar_overdenture', 'bar_attachment'] as const;
/** Work that puts a crown on the tooth (crown-margin leakage needs one). */
export const CROWN_KINDS = ['crown', 'bridge_abutment'] as const;

export interface ToothState {
  status: string;
  /** Types of the tooth's open (not treated) conditions. */
  open_conditions?: readonly string[];
}

/** Rule 15: whether a kind of work may be recorded on a tooth in this state. */
export const kindAllowedOn = (kind: string, tooth: ToothState): boolean => {
  if (tooth.status === 'implant') return has(KINDS_ON_IMPLANT, kind);
  if (tooth.status === 'missing') return has(KINDS_ON_MISSING, kind) || has(WARNED_ON_MISSING, kind);
  if (tooth.open_conditions?.includes('retained_root')) return has(KINDS_ON_RETAINED_ROOT, kind);
  return !has(IMPLANT_ONLY_KINDS, kind);
};

/**
 * Rule 15 for spanning work (021 US6): a span crosses gaps, so a missing covered tooth always takes it; any other
 * covered tooth is checked as table A.3 checks one tooth (a bar rests on implants only, a denture not on an implant
 * or a retained root, an overdenture on implants or natural teeth).
 */
export const kindAllowedInSpan = (kind: string, tooth: ToothState): boolean => tooth.status === 'missing' || kindAllowedOn(kind, tooth);

/** The kinds a form offers for a tooth in this state: spanning kinds by the span rule, the others by table A.3. */
export const kindOfferedOn = (kind: string, tooth: ToothState): boolean =>
  has(COVERED_TEETH_KINDS, kind) ? kindAllowedInSpan(kind, tooth) : kindAllowedOn(kind, tooth);

/** Rule 15 over the covered teeth of spanning work: each takes the kind, and implant-retained work has an implant. */
export const spanFailures = (kind: string, covered: readonly ToothState[]): RuleFailure[] => {
  if (!has(COVERED_TEETH_KINDS, kind)) return [];
  const failures: RuleFailure[] = [];
  if (covered.some((tooth) => !kindAllowedInSpan(kind, tooth))) failures.push({ field: 'dental.covered_teeth', key: 'dental.kind_not_allowed_on_state' });
  if (has(IMPLANT_RETAINED_KINDS, kind) && !covered.some((tooth) => tooth.status === 'implant')) failures.push({ field: 'dental.covered_teeth', key: 'dental.span_needs_implant' });
  return failures;
};

/** The covered teeth a span refusal is about: those the kind cannot be recorded on as they are now. */
export const refusedCoveredTeeth = (kind: string, covered: readonly number[], states: readonly ToothState[]): number[] =>
  covered.filter((_number, index) => !kindAllowedInSpan(kind, states[index] ?? { status: 'present' }));

/** `covered_teeth`: required for the spanning kinds (≥ 1 tooth, one arch, including the procedure's tooth), refused for others. */
export const coveredTeethValid = (kind: string, covered: readonly number[], toothNumber: number): boolean => {
  if (!has(COVERED_TEETH_KINDS, kind)) return covered.length === 0;
  if (covered.length === 0 || !covered.includes(toothNumber)) return false;
  const arches = new Set(covered.map((n) => TEETH.get(n)?.arch));
  return !arches.has(undefined) && arches.size === 1;
};

/** The tooth the work's row sits on: the lowest covered tooth for the spanning kinds, else the procedure's tooth. */
export const rowToothOf = (kind: string, toothNumber: number, covered: readonly number[]): number =>
  has(COVERED_TEETH_KINDS, kind) && covered.length > 0 ? Math.min(...covered) : toothNumber;

/** The stored form of covered teeth: each number once, ascending. */
export const normaliseCoveredTeeth = (covered: readonly number[]): number[] => [...new Set(covered)].sort((a, b) => a - b);

export interface WorkInput {
  kind: string;
  tooth_number: number;
  material_code?: string | null;
  parapulpal_pin?: boolean | null;
  covered_teeth?: readonly number[] | null;
}

/**
 * Rule 15 (tables A.2–A.3): every field of the work recorded on a tooth that does not fit its kind or the tooth.
 * Spanning work is checked over the states of its covered teeth (`covered`, in any order; the procedure's tooth
 * alone when not given) once their numbers are valid.
 */
export const workFailures = (input: WorkInput, tooth: ToothState, covered?: readonly ToothState[]): RuleFailure[] => {
  const failures: RuleFailure[] = [];
  const { kind } = input;
  if (input.material_code != null && !has(materialsFor(kind), input.material_code)) {
    failures.push({ field: 'dental.material_code', key: 'dental.material_not_allowed', params: { allowed: materialsFor(kind).join(', ') } });
  }
  if (input.parapulpal_pin === true && !has(PARAPULPAL_PIN_KINDS, kind)) failures.push({ field: 'dental.parapulpal_pin', key: 'dental.parapulpal_pin_not_allowed' });
  if (!coveredTeethValid(kind, input.covered_teeth ?? [], input.tooth_number)) failures.push({ field: 'dental.covered_teeth', key: 'dental.covered_teeth_invalid' });
  else if (has(COVERED_TEETH_KINDS, kind)) failures.push(...spanFailures(kind, covered ?? [tooth]));
  if (!has(COVERED_TEETH_KINDS, kind) && !kindAllowedOn(kind, tooth)) failures.push({ field: 'dental.kind', key: 'dental.kind_not_allowed_on_state' });
  return failures;
};

// ---- tooth-record fields (rules 17–18 notes) ---------------------------------------------------------------------

export interface ToothFieldsInput {
  status: string;
  mobility?: number | null;
  missing_detail?: string | null;
}

/** `missing_detail` only while the tooth is missing; no mobility on a missing tooth; mobility 0–3. */
export const toothFailures = (input: ToothFieldsInput): RuleFailure[] => {
  const failures: RuleFailure[] = [];
  if (input.missing_detail != null && (input.status !== 'missing' || !has(MISSING_DETAILS, input.missing_detail))) {
    failures.push({ field: 'missing_detail', key: 'dental.missing_detail_requires_missing' });
  }
  if (input.mobility != null) {
    if (input.status === 'missing') failures.push({ field: 'mobility', key: 'dental.mobility_on_missing' });
    else if (!has([0, 1, 2, 3], input.mobility)) failures.push({ field: 'mobility', key: 'dental.mobility_invalid' });
  }
  return failures;
};

// ---- rule 19 contradiction warnings (the save succeeds) ----------------------------------------------------------

export const WARNINGS = {
  workOnMissing: 'dental.warn_work_on_missing',
  leakageWithoutCrown: 'dental.warn_leakage_without_crown',
  implantMobility: 'dental.warn_implant_mobility',
  dentureOverPresent: 'dental.warn_denture_over_present',
} as const;

/** A condition that contradicts the tooth: caries on a missing tooth; crown-margin leakage with no crown recorded. */
export const conditionWarnings = (condition: string, tooth: { status: string; work_kinds?: readonly string[] }): string[] => {
  const warnings: string[] = [];
  if (condition === 'caries' && tooth.status === 'missing') warnings.push(WARNINGS.workOnMissing);
  if (condition === 'crown_margin_leakage' && !(tooth.work_kinds ?? []).some((kind) => has(CROWN_KINDS, kind))) warnings.push(WARNINGS.leakageWithoutCrown);
  return warnings;
};

/** Work that contradicts the tooth: a filling or root canal on a missing tooth; a removable kind over present natural teeth. */
export const workWarnings = (kind: string, tooth: { status: string }, coveredStatuses: readonly string[] = []): string[] => {
  const warnings: string[] = [];
  if (has(WARNED_ON_MISSING, kind) && tooth.status === 'missing') warnings.push(WARNINGS.workOnMissing);
  if (has(REMOVABLE_KINDS, kind) && coveredStatuses.includes('present')) warnings.push(WARNINGS.dentureOverPresent);
  return warnings;
};

/** A tooth record that contradicts itself: mobility 3 on an implant. */
export const toothWarnings = (tooth: { status: string; mobility?: number | null }): string[] =>
  tooth.status === 'implant' && tooth.mobility === 3 ? [WARNINGS.implantMobility] : [];
