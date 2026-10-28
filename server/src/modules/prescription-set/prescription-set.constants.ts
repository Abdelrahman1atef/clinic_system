/**
 * 053 phase 1b (MVP v1.51 §28 RX18): favourite prescription sets — personal (its owner, Prescriptions Write, ≤ 50 each) or
 * clinic-wide (Drug Catalog Write); 1–10 lines; the sets whose diagnosis codes match the visit's come first, then personal,
 * then clinic-wide. A set never holds a controlled drug at use: such a line (or a deactivated one) is skipped with a note.
 */

export const MAX_SET_ITEMS = 10;
export const MAX_PERSONAL_SETS = 50;
export const MAX_DIAGNOSIS_CODES = 20;
export const DIAGNOSIS_CODE_MAX = 32;
export const NAME_MAX = 80;
export const MAX_POSITION = 9999;

/** Who a set is for: the signed-in prescriber's own, or the clinic's (Drug Catalog Write). */
export const SET_SCOPES = ['personal', 'clinic'] as const;
export type SetScope = (typeof SET_SCOPES)[number];

/** What a create or an update may send (mass-assignment guard); `scope` is read on create only. */
export const SET_FIELDS = ['name', 'name_ar', 'diagnosis_codes', 'items', 'position', 'is_active'] as const;

/** What one stored line may carry (the set's JSON `items`). */
export const SET_ITEM_FIELDS = [
  'drug_catalog_item_id', 'drug_seed_key', 'generic_name', 'generic_name_ar', 'form', 'strength', 'route', 'dose', 'dose_unit', 'frequency',
  'duration_days', 'prn', 'prn_reason', 'mg_per_kg', 'instructions_en', 'instructions_ar',
] as const;

/** Why a line of a set was not put on the draft (RX18: deactivated or controlled entries are skipped with a note). */
export const SKIP_REASONS = ['inactive', 'controlled', 'missing'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** Seed rows written per statement. */
export const SEED_CHUNK = 50;
