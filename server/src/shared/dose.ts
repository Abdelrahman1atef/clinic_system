/**
 * 053 (MVP v1.51 §28 RX6, RX9): dose arithmetic of a prescription line — pure functions, mirrored line by line in
 * `client/src/components/prescriptions/dose.ts` and pinned by `tests/fixtures/dose-reference.json` (both sides run it).
 * Phase 1b adds `doseFromWeight` (child dosing, RX14).
 */

export const DOSE_FREQUENCIES = ['once_daily', 'bid', 'tid', 'qid', 'q4h', 'q6h', 'q8h', 'q12h', 'at_bedtime', 'stat'] as const;
export type DoseFrequency = (typeof DOSE_FREQUENCIES)[number];

export const DOSE_UNITS = ['mg', 'g', 'ml', 'tablet', 'capsule', 'drop', 'application', 'puff', 'lozenge', 'sachet', 'other'] as const;
export type DoseUnit = (typeof DOSE_UNITS)[number];

export const DRUG_FORMS = ['tablet', 'capsule', 'suspension', 'syrup', 'solution', 'mouthwash', 'gel', 'paste', 'ointment', 'cream', 'drops', 'lozenge', 'spray', 'other'] as const;
export type DrugForm = (typeof DRUG_FORMS)[number];

export const QUANTITY_UNITS = ['tablet', 'capsule', 'ml', 'bottle', 'tube', 'pack', 'sachet', 'other'] as const;
export type QuantityUnit = (typeof QUANTITY_UNITS)[number];

/** Doses a day of each frequency (`stat` = one dose; a PRN line counts its scheduled maximum). */
export const TIMES_PER_DAY: Readonly<Record<DoseFrequency, number>> = {
  once_daily: 1,
  bid: 2,
  tid: 3,
  qid: 4,
  q4h: 6,
  q6h: 4,
  q8h: 3,
  q12h: 2,
  at_bedtime: 1,
  stat: 1,
};

export const timesPerDay = (frequency: DoseFrequency): number => TIMES_PER_DAY[frequency];

/** Days a line runs for: a `stat` dose is one day, anything else its duration (no duration = no course). */
export const courseDays = (frequency: DoseFrequency, durationDays: number | null): number | null =>
  frequency === 'stat' ? 1 : durationDays !== null && durationDays > 0 ? durationDays : null;

/** Liquid forms dispensed by volume. */
const LIQUIDS: readonly DrugForm[] = ['suspension', 'syrup', 'solution', 'mouthwash'];
/** Forms dispensed as one container whatever the course. */
const ONE_TUBE: readonly DrugForm[] = ['gel', 'paste', 'ointment', 'cream'];
const ONE_BOTTLE: readonly DrugForm[] = ['drops', 'spray'];

export interface QuantityInput {
  dose: number;
  dose_unit: DoseUnit;
  frequency: DoseFrequency;
  duration_days: number | null;
  form: DrugForm;
}

export interface Quantity {
  quantity: number;
  unit: QuantityUnit;
}

/** Rounds to two decimals (the column's scale) without binary noise. */
const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * RX6: the default quantity to dispense — tablets / capsules / lozenges / sachets counted (rounded up), liquids in mL, a
 * tube for gels and pastes, a bottle for drops and sprays; `null` when it cannot be told (another unit, no course).
 */
export const quantityFor = (input: QuantityInput): Quantity | null => {
  if (ONE_TUBE.includes(input.form)) return { quantity: 1, unit: 'tube' };
  if (ONE_BOTTLE.includes(input.form)) return { quantity: 1, unit: 'bottle' };
  const days = courseDays(input.frequency, input.duration_days);
  if (days === null || !(input.dose > 0)) return null;
  const total = input.dose * timesPerDay(input.frequency) * days;
  if (input.dose_unit === 'tablet' && input.form === 'tablet') return { quantity: Math.ceil(total), unit: 'tablet' };
  if (input.dose_unit === 'capsule' && input.form === 'capsule') return { quantity: Math.ceil(total), unit: 'capsule' };
  if (input.dose_unit === 'lozenge' && input.form === 'lozenge') return { quantity: Math.ceil(total), unit: 'other' };
  if (input.dose_unit === 'sachet') return { quantity: Math.ceil(total), unit: 'sachet' };
  if (input.dose_unit === 'ml' && LIQUIDS.includes(input.form)) return { quantity: round2(total), unit: 'ml' };
  return null;
};

export interface DailyMgInput {
  dose: number;
  dose_unit: DoseUnit;
  frequency: DoseFrequency;
  /** mg in one unit (tablet / capsule), or in `strength_per_ml` mL of a liquid. */
  strength_mg: number | null;
  /** The volume `strength_mg` is in (5 for "250 mg/5 mL"); absent for a solid. */
  strength_per_ml: number | null;
}

/** mg in one dose, or `null` when the strength does not tell it. */
export const mgPerDose = (input: Omit<DailyMgInput, 'frequency'>): number | null => {
  if (!(input.dose > 0)) return null;
  switch (input.dose_unit) {
    case 'mg':
      return input.dose;
    case 'g':
      return input.dose * 1000;
    case 'tablet':
    case 'capsule':
      return input.strength_mg !== null ? input.dose * input.strength_mg : null;
    case 'ml':
      return input.strength_mg !== null && input.strength_per_ml !== null && input.strength_per_ml > 0
        ? (input.dose * input.strength_mg) / input.strength_per_ml
        : null;
    default:
      return null;
  }
};

/** RX9: the daily total in mg (the scheduled maximum for a PRN line), or `null` when it cannot be told. */
export const dailyMg = (input: DailyMgInput): number | null => {
  const single = mgPerDose(input);
  return single === null ? null : round2(single * timesPerDay(input.frequency));
};

/** `YYYY-MM-DD` plus `days` calendar days. */
const plusDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** RX9 / RX20: the last day of a course issued on `issuedOn` (inclusive); `null` without a course. */
export const courseEnd = (issuedOn: string, frequency: DoseFrequency, durationDays: number | null): string | null => {
  const days = courseDays(frequency, durationDays);
  return days === null ? null : plusDays(issuedOn, days - 1);
};
