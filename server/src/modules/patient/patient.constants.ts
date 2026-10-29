import { $Enums } from '@prisma/client';

export const PATIENT_STATUSES = Object.values($Enums.PatientStatus) as readonly $Enums.PatientStatus[];
/** Patients-list status filter: a status, or `all` (013 B008-4). Omitted still means `active`. */
export const PATIENT_STATUS_FILTERS = [...PATIENT_STATUSES, 'all'] as const;
export type PatientStatusFilter = (typeof PATIENT_STATUS_FILTERS)[number];
export const GENDERS = Object.values($Enums.Gender) as readonly $Enums.Gender[];
export const REFERRAL_SOURCES = Object.values($Enums.ReferralSource) as readonly $Enums.ReferralSource[];

/** Blood types as the spec literals accepted by the API; mapped to Prisma enum identifiers. */
export const BLOOD_TYPE_LITERALS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodTypeLiteral = (typeof BLOOD_TYPE_LITERALS)[number];

export const BLOOD_TYPE_TO_ENUM: Record<BloodTypeLiteral, $Enums.BloodType> = {
  'A+': 'A_POS', 'A-': 'A_NEG', 'B+': 'B_POS', 'B-': 'B_NEG', 'AB+': 'AB_POS', 'AB-': 'AB_NEG', 'O+': 'O_POS', 'O-': 'O_NEG',
};
export const BLOOD_TYPE_TO_LITERAL: Record<$Enums.BloodType, BloodTypeLiteral> = {
  A_POS: 'A+', A_NEG: 'A-', B_POS: 'B+', B_NEG: 'B-', AB_POS: 'AB+', AB_NEG: 'AB-', O_POS: 'O+', O_NEG: 'O-',
};

export const PREFERRED_LANGUAGES = ['en', 'ar'] as const;

/** 037 (MVP v1.33 §7 rule 13): the identity documents a patient's `national_id` comes from. */
export const NATIONAL_ID_TYPES = ['national_id', 'iqama', 'passport', 'border_number'] as const;

/** 053 phase 1b (MVP v1.51 §7, §28 RX21): what the patient said about allergies, and the female patient's pregnancy flag. */
export const ALLERGY_STATUSES = Object.values($Enums.AllergyStatus) as readonly $Enums.AllergyStatus[];
export const PREGNANCY_STATUSES = Object.values($Enums.PregnancyStatus) as readonly $Enums.PregnancyStatus[];

export const PATIENT_CREATE_FIELDS = [
  'branch_id', 'first_name', 'middle_name', 'last_name', 'first_name_ar', 'middle_name_ar', 'last_name_ar', 'date_of_birth', 'gender', 'national_id',
  // 037 (MVP v1.33 §7 rule 13): the document the ID number is from.
  'national_id_type',
  'phone', 'phone_secondary', 'whatsapp_number', 'email', 'address', 'city', 'country', 'blood_type',
  'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relation', 'preferred_language',
  'occupation', 'referral_source', 'referred_by_patient_id', 'medical_notes', 'allergies', 'chronic_conditions',
  'current_medications', 'tags',
  // 021 US18 (MVP v1.16 §7): ISO 3166-1 alpha-2, from server/src/shared/countries.ts (checked by the service). The photo
  // (`photo_key`) is never set here — it is uploaded through POST /patients/:id/photo.
  'nationality',
  // 026 (D21, FR-048): the clinic's old file number, kept and searchable alongside the new one.
  'previous_file_number',
  // 053 phase 1b (MVP v1.51 §7, §28 RX21): the allergy status (worked out with the list by the service) and the pregnancy flag.
  'allergy_status', 'pregnancy_status', 'pregnancy_status_on', 'pregnancy_due_on',
] as const;
export const PATIENT_UPDATABLE_FIELDS = PATIENT_CREATE_FIELDS.filter((f) => f !== 'branch_id');

/** 021 (MVP v1.16 §7 rule 10): the kinds of a tooth's history — the `kinds` filter values, in display order. */
export const TOOTH_HISTORY_KINDS = ['status', 'conditions', 'procedures', 'findings', 'plans', 'perio', 'documents'] as const;
export type ToothHistoryKind = (typeof TOOTH_HISTORY_KINDS)[number];
