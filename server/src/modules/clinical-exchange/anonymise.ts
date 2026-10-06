import { randomUUID } from 'crypto';

/**
 * 021 US14 (clinical_exchange) T134 — FR-089, X1, SC-010 (research R29): strips every direct identifier
 * from a patient record before an export leaves the server, and replaces the real id with a fresh random
 * token so the same patient never produces a traceable id across exports.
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
] as const;

export const randomPatientToken = (): string => randomUUID();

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
