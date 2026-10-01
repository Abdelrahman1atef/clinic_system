/**
 * Spec §9 `VisitIntake` (v1.15, rule 17) — the intake rules as data and pure functions (020 research R5).
 * The ranges catch typing mistakes; they are not clinical limits. Mirrored line by line in
 * `client/src/components/intake/intake.ts`; both sides are tested against `tests/fixtures/intake-reference.json`.
 */

export const INTAKE_FIELD_NAMES = [
  'systolic', 'diastolic', 'pulse', 'respiratory_rate', 'temperature', 'oxygen_saturation', 'blood_glucose', 'weight', 'height',
] as const;
export type IntakeFieldName = (typeof INTAKE_FIELD_NAMES)[number];

export type IntakeUnit = 'mmhg' | 'bpm' | 'breaths' | 'celsius' | 'percent' | 'mgdl' | 'kg' | 'cm';

export interface IntakeFieldRule {
  min: number;
  max: number;
  /** Decimal places a value may carry. */
  decimals: number;
  /** The fixed unit (rule 17); the client reads its label from `intake.units.<unit>`. */
  unit: IntakeUnit;
}

export const INTAKE_FIELDS: Readonly<Record<IntakeFieldName, IntakeFieldRule>> = {
  systolic: { min: 50, max: 260, decimals: 0, unit: 'mmhg' },
  diastolic: { min: 30, max: 160, decimals: 0, unit: 'mmhg' },
  pulse: { min: 20, max: 250, decimals: 0, unit: 'bpm' },
  respiratory_rate: { min: 4, max: 80, decimals: 0, unit: 'breaths' },
  temperature: { min: 30, max: 45, decimals: 1, unit: 'celsius' },
  oxygen_saturation: { min: 50, max: 100, decimals: 0, unit: 'percent' },
  blood_glucose: { min: 20, max: 800, decimals: 0, unit: 'mgdl' },
  weight: { min: 0.5, max: 500, decimals: 2, unit: 'kg' },
  height: { min: 20, max: 260, decimals: 1, unit: 'cm' },
};

export const GLUCOSE_TIMINGS = ['fasting', 'random'] as const;
export type GlucoseTiming = (typeof GLUCOSE_TIMINGS)[number];

export const MAX_INTAKE_NOTES = 1000;

/** The nine values and the note, as numbers (`null` or absent = not recorded). */
export type IntakeValues = Partial<Record<IntakeFieldName, number | null>> & { notes?: string | null };

const hasDecimalsWithin = (value: number, decimals: number) => {
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-9;
};

/** A finite number inside the field's range with at most its allowed decimals. */
export const isValidIntakeValue = (field: IntakeFieldName, value: unknown): value is number => {
  const rule = INTAKE_FIELDS[field];
  return typeof value === 'number' && Number.isFinite(value) && value >= rule.min && value <= rule.max && hasDecimalsWithin(value, rule.decimals);
};

/**
 * Body-mass index: weight (kg) / height (m) squared, one decimal. `null` unless both values are present and in
 * range ("not enough data"). Never stored.
 */
export const bmi = (weight: number | null | undefined, height: number | null | undefined): number | null => {
  if (!isValidIntakeValue('weight', weight) || !isValidIntakeValue('height', height)) return null;
  const metres = height / 100;
  return Math.round((weight / (metres * metres)) * 10) / 10;
};

/** True when no value and no note is present (the blood-sugar mark alone does not count). */
export const isEmptyIntake = (values: IntakeValues | null | undefined): boolean => {
  if (!values) return true;
  const hasValue = INTAKE_FIELD_NAMES.some((field) => values[field] !== null && values[field] !== undefined);
  const hasNote = typeof values.notes === 'string' && values.notes.trim() !== '';
  return !hasValue && !hasNote;
};
