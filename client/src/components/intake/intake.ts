import type { TFunction } from 'i18next';
import i18n from '../../i18n';
import type { Intake } from '../../api/intake';

/**
 * Spec §9 `VisitIntake` (v1.15, rule 17) — the intake rules as data and pure functions. The first part mirrors
 * server/src/shared/intake.ts line by line (020 research R5); both are checked against intake-reference.json.
 * The second part is client-only: typed-number parsing, who may read or record where, and the summary line.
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
  /** The fixed unit (rule 17); its label is `intake.units.<unit>`. */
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

// ---- client only ------------------------------------------------------------------------------------------

const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0;
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

/**
 * A typed value as a number (research R8): Arabic-Indic digits and the Arabic decimal separator are folded to ASCII
 * first. `null` = the field is empty (not recorded); `NaN` = not a number.
 */
export const parseNumber = (text: string): number | null => {
  const folded = text
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - EXTENDED_ARABIC_INDIC_ZERO))
    .replace(/[٫,]/g, '.')
    .trim();
  if (folded === '') return null;
  return PLAIN_NUMBER.test(folded) ? Number(folded) : Number.NaN;
};

type Can = (resource: string, action: string) => boolean;

/** MVP §9 rule 18: an appointment reader sees the intake only with *Record intake* or the right to read visits. */
export const canReadOnAppointment = (can: Can): boolean =>
  can('appointments', 'read') && (can('encounters', 'record_intake') || can('encounters', 'read'));

// 039 (MVP v1.35 §8 rule 22): a patient paying at the desk takes the intake too (mirror of the server's DESK_STATUSES).
const DESK_STATUSES: readonly string[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'];

/** MVP §9 rule 18: today's scheduled, confirmed or checked-in appointment, or one whose visit is in progress. */
export const canRecordOnAppointment = (can: Can, appointment: { status: string; date: string }, today: string): boolean =>
  can('appointments', 'read') &&
  can('encounters', 'record_intake') &&
  (appointment.status === 'in_progress' || (DESK_STATUSES.includes(appointment.status) && appointment.date.slice(0, 10) === today));

/** MVP §9 rule 18: an in-progress visit, for a reader of visits who may record an intake. */
export const canRecordInVisit = (can: Can, encounter: { status: string }): boolean =>
  can('encounters', 'read') && can('encounters', 'record_intake') && encounter.status === 'in_progress';

/** Digits follow the interface language (spec edge case *Units*); never grouped, at most two decimals. */
export const formatIntakeNumber = (value: number, language: string = i18n.language): string =>
  new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { useGrouping: false, maximumFractionDigits: 2 }).format(value);

/** `120/80`, with a dash for the half that was not recorded. */
export const pressureText = (systolic: number | null, diastolic: number | null, language: string = i18n.language): string =>
  `${systolic === null ? '—' : formatIntakeNumber(systolic, language)}/${diastolic === null ? '—' : formatIntakeNumber(diastolic, language)}`;

/** `72 bpm`, `36.8 °C`, `98%` — the number in the interface language with the field's fixed unit. */
export const valueWithUnit = (field: IntakeFieldName, value: number, t: TFunction, language: string = i18n.language): string => {
  const { unit } = INTAKE_FIELDS[field];
  const label = t(`intake.units.${unit}`);
  return unit === 'percent' ? `${formatIntakeNumber(value, language)}${label}` : `${formatIntakeNumber(value, language)} ${label}`;
};

/** The range and unit shown under a field, e.g. `50–260 mmHg` (from `INTAKE_FIELDS`, so it cannot drift from the checks). */
export const rangeHint = (field: IntakeFieldName, t: TFunction, language: string = i18n.language): string => {
  const rule = INTAKE_FIELDS[field];
  return t('intake.range_hint', { min: formatIntakeNumber(rule.min, language), max: formatIntakeNumber(rule.max, language), unit: t(`intake.units.${rule.unit}`) });
};

/**
 * The recorded values in one line for the visit summary (contracts/ui.md §5), e.g.
 * `BP 120/80 · Pulse 72 · Temp 36.8 °C · BMI 25.2`. Empty when nothing but a note was recorded.
 */
export const summaryLine = (intake: Intake, t: TFunction): string => {
  const parts: string[] = [];
  const n = (value: number) => formatIntakeNumber(value);
  if (intake.systolic !== null || intake.diastolic !== null) parts.push(`${t('intake.short.bp')} ${pressureText(intake.systolic, intake.diastolic)}`);
  if (intake.pulse !== null) parts.push(`${t('intake.short.pulse')} ${n(intake.pulse)}`);
  if (intake.respiratory_rate !== null) parts.push(`${t('intake.short.rr')} ${n(intake.respiratory_rate)}`);
  if (intake.temperature !== null) parts.push(`${t('intake.short.temp')} ${valueWithUnit('temperature', intake.temperature, t)}`);
  if (intake.oxygen_saturation !== null) parts.push(`${t('intake.short.spo2')} ${valueWithUnit('oxygen_saturation', intake.oxygen_saturation, t)}`);
  if (intake.blood_glucose !== null) parts.push(`${t('intake.short.glucose')} ${valueWithUnit('blood_glucose', intake.blood_glucose, t)}`);
  if (intake.weight !== null) parts.push(`${t('intake.short.weight')} ${valueWithUnit('weight', intake.weight, t)}`);
  if (intake.height !== null) parts.push(`${t('intake.short.height')} ${valueWithUnit('height', intake.height, t)}`);
  if (intake.bmi !== null) parts.push(`${t('intake.short.bmi')} ${n(intake.bmi)}`);
  return parts.join(' · ');
};
