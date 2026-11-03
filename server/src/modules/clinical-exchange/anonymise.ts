import { randomInt, randomUUID } from 'crypto';

/**
 * 021 US14 (clinical_exchange) T134 — FR-089, X1, SC-010 (research R29): strips every direct identifier
 * from a patient record before an export leaves the server, and replaces the real id with a fresh random
 * token so the same patient never produces a traceable id across exports.
 *
 * Audit C4-20 (MVP v1.61.6 section 10 X1): what is left - gender, birth year, the clinical content and (shifted) dates - is *pseudonymised*, not anonymous, and
 * every screen and file says so. Dates of one export move together by one random number of days, so the intervals a clinician reads (a perio exam against the
 * next) survive while the exact days do not.
 */

const DIRECT_IDENTIFIER_FIELDS = [
  'id',
  'patient_number',
  'first_name',
  'middle_name',
  'last_name',
  'first_name_ar',
  'middle_name_ar',
  'last_name_ar',
  'national_id',
  'photo_key',
  'phone',
  'phone_normalized',
  'phone_secondary',
  'phone_secondary_normalized',
  'whatsapp_number',
  'whatsapp_normalized',
  'email',
  'address',
  'city',
  'emergency_contact_name',
  'emergency_contact_phone',
  'emergency_contact_relation',
  'medical_notes',
  'notes',
  'referred_by_patient_id',
  'date_of_birth',
  // C4-20: not emitted today; listed so a future output that spreads the record cannot carry them.
  'previous_file_number',
  'tags',
  'occupation',
] as const;

export const randomPatientToken = (): string => randomUUID();

/** C4-20: one export's date shift, 1-180 days either way - never 0, so no date is left as it was. */
export const randomDateShiftDays = (): number => randomInt(1, 181) * (randomInt(0, 2) === 0 ? -1 : 1);

/** A `YYYY-MM-DD` day or an ISO instant moved by `days`, in the shape it came in; text that is not a date is returned as it is. */
export const shiftDateText = (value: string, days: number): string => {
  const moved = new Date(new Date(value).getTime() + days * 86_400_000);
  if (Number.isNaN(moved.getTime())) return value;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? moved.toISOString().slice(0, 10) : moved.toISOString();
};

export interface AnonymisedPatient {
  patient_token: string;
  birth_year: number | null;
  [key: string]: unknown;
}

/** Pure function — never persists, never reaches the database. */
export const anonymise = (patient: Record<string, unknown>): AnonymisedPatient => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patient)) {
    if ((DIRECT_IDENTIFIER_FIELDS as readonly string[]).includes(key)) continue;
    result[key] = value;
  }

  const dob = patient.date_of_birth;
  let birth_year: number | null = null;
  if (dob != null) {
    const date = dob instanceof Date ? dob : new Date(dob as string);
    if (!Number.isNaN(date.getTime())) birth_year = date.getUTCFullYear();
  }

  return {
    ...result,
    patient_token: randomPatientToken(),
    birth_year,
  };
};
