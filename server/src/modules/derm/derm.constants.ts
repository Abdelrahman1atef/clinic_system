import {
  DermAnswer,
  DermBiopsyMethod,
  DermBodySite,
  DermBorder,
  DermColour,
  DermDistribution,
  DermInformedHow,
  DermLesionStatus,
  DermLesionType,
  DermMargins,
  DermSettingsKind,
  DermSide,
  DermView,
} from '@prisma/client';

/**
 * 038 (MVP v1.34 §27): the dermatology module's reference data — the British Association of Dermatologists' body sites
 * with the views they are drawn on and whether they take a side, the value lists, the warning and turnaround thresholds,
 * and the per-kind procedure settings (research R2–R4, data-model.md).
 */

export interface BodySiteDef {
  slug: DermBodySite;
  /** The BAD national code (NHS Data Dictionary, *Dermatologist body site classification*). */
  bad: string;
  views: readonly DermView[];
  sided: boolean;
}

/** `sided`: every site but the midline ones (mouth, tongue, teeth, umbilicus, penis, vulva, perianal) takes a left or right side. */
const site = (slug: DermBodySite, bad: string, views: readonly DermView[], sided: boolean): BodySiteDef => ({ slug, bad, views, sided });
const FRONT = ['front'] as const;
const BACK = ['back'] as const;
const BOTH = ['front', 'back'] as const;

export const BODY_SITES: readonly BodySiteDef[] = [
  site('scalp', '0', BOTH, true),
  site('face', '1', FRONT, true),
  site('forehead_temples', '2', FRONT, true),
  site('eyelid_periocular', '3', FRONT, true),
  site('eye', '4', FRONT, true),
  site('nose', '5', FRONT, true),
  site('cheek', '6', FRONT, true),
  site('lips_perioral', '7', FRONT, true),
  site('mouth', '8', FRONT, false),
  site('tongue', '9', FRONT, false),
  site('teeth_gingivae', 'A', FRONT, false),
  site('beard_area', 'B', FRONT, true),
  site('neck', 'C', BOTH, true),
  site('ear', 'D', BOTH, true),
  site('toe', 'E', FRONT, true),
  site('foot_plantar', 'F', BACK, true),
  site('palmoplantar', 'G', BOTH, true),
  site('hand_palmar', 'H', FRONT, true),
  site('finger_thumb', 'J', BOTH, true),
  site('forearm_wrist', 'K', BOTH, true),
  site('arm', 'L', BOTH, true),
  site('leg_ankle', 'M', BOTH, true),
  site('thigh', 'N', BOTH, true),
  site('fingernails', 'P', FRONT, true),
  site('nails_paronychial', 'Q', BOTH, true),
  site('toenails', 'R', FRONT, true),
  site('trunk', 'S', BOTH, true),
  site('flexures', 'T', BOTH, true),
  site('genital', 'W', FRONT, true),
  site('penis', 'X', FRONT, false),
  site('vulva', 'Y', FRONT, false),
  site('scrotum', 'a', FRONT, true),
  site('perianal_perineal', 'b', BACK, false),
  site('breast_nipple', 'c', FRONT, true),
  site('umbilicus', 'd', FRONT, false),
  site('axilla', 'e', FRONT, true),
];

export const bodySiteOf = (slug: string): BodySiteDef | undefined => BODY_SITES.find((s) => s.slug === slug);

export const BODY_SITE_VALUES = Object.values(DermBodySite);
export const SIDE_VALUES = Object.values(DermSide);
export const VIEW_VALUES = Object.values(DermView);
export const LESION_TYPE_VALUES = Object.values(DermLesionType);
export const COLOUR_VALUES = Object.values(DermColour);
export const BORDER_VALUES = Object.values(DermBorder);
export const DISTRIBUTION_VALUES = Object.values(DermDistribution);
export const LESION_STATUS_VALUES = Object.values(DermLesionStatus);
export const ANSWER_VALUES = Object.values(DermAnswer);
export const BIOPSY_METHOD_VALUES = Object.values(DermBiopsyMethod);
export const MARGINS_VALUES = Object.values(DermMargins);
export const INFORMED_HOW_VALUES = Object.values(DermInformedHow);
export const SETTINGS_KIND_VALUES = Object.values(DermSettingsKind);

/** DM5: a diameter at or above this many millimetres is a warning sign. */
export const WARNING_SIZE_MM = 6;
/** DM7: a biopsy awaiting its result for more days than this is overdue. */
export const BIOPSY_TURNAROUND_DAYS = 14;
/** Audit CLN-10 (D10): a recorded result whose patient is not yet told is an overdue item after this many days (at once when the biopsy was already overdue). */
export const BIOPSY_TELL_DAYS = 2;

export const SIZE_MIN_MM = 0.1;
export const SIZE_MAX_MM = 999.9;
export const NOTE_MAX = 1000;
export const LABORATORY_MAX = 150;
export const SPECIMEN_LABEL_MAX = 60;
export const DIAGNOSIS_TEXT_MAX = 300;
export const TITLE_MAX = 200;
export const MAX_TREATED_LESIONS = 50;

/** The ABCDE answers of an observation (DM5). */
export const ABCDE_FIELDS = ['asymmetry', 'border_irregular', 'colour_varied', 'diameter_6mm', 'evolving'] as const;
export type AbcdeField = (typeof ABCDE_FIELDS)[number];

export const LESION_FIELDS = ['body_site', 'side', 'view', 'pos_x', 'pos_y', 'lesion_type', 'size_mm', 'colour', 'border', 'distribution', 'note'] as const;

/** DM8 — the settings a procedure of each kind may carry; every field optional, unknown fields refused. */
export type SettingRule = { type: 'string'; max: number } | { type: 'number'; min: number; max: number; integer?: boolean };

export const SETTINGS_FIELDS: Readonly<Record<DermSettingsKind, Readonly<Record<string, SettingRule>>>> = {
  laser: {
    device: { type: 'string', max: 100 },
    wavelength_nm: { type: 'number', min: 100, max: 12000, integer: true },
    fluence_j_cm2: { type: 'number', min: 0, max: 1000 },
    spot_mm: { type: 'number', min: 0.1, max: 50 },
    pulses: { type: 'number', min: 1, max: 100000, integer: true },
    area: { type: 'string', max: 200 },
  },
  cryotherapy: {
    cycles: { type: 'number', min: 1, max: 10, integer: true },
    freeze_seconds: { type: 'number', min: 1, max: 120, integer: true },
  },
  injection: {
    product: { type: 'string', max: 100 },
    dose: { type: 'string', max: 50 },
    units: { type: 'number', min: 0, max: 1000 },
    sites: { type: 'string', max: 200 },
  },
};

/** True when `settings` is a plain object whose every key is a known field of `kind` with a valid value. */
export const isValidSettings = (kind: string, settings: unknown): boolean => {
  const rules = SETTINGS_FIELDS[kind as DermSettingsKind];
  if (!rules || !settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
  return Object.entries(settings as Record<string, unknown>).every(([key, value]) => {
    const rule = rules[key];
    if (!rule) return false;
    if (value === null) return true;
    if (rule.type === 'string') return typeof value === 'string' && value.trim().length <= rule.max;
    return typeof value === 'number' && Number.isFinite(value) && value >= rule.min && value <= rule.max && (!rule.integer || Number.isInteger(value));
  });
};

/** The specialty slug the module belongs to (registry, seeders, services' `specialty` column). */
export const DERM_SPECIALTY = 'dermatology';
