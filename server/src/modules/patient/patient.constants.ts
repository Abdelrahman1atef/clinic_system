import { $Enums } from '@prisma/client';

export const PATIENT_STATUSES = Object.values($Enums.PatientStatus) as readonly $Enums.PatientStatus[];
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

export const PATIENT_CREATE_FIELDS = [
  'branch_id', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar', 'date_of_birth', 'gender', 'national_id',
  'phone', 'phone_secondary', 'whatsapp_number', 'email', 'address', 'city', 'country', 'blood_type',
  'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relation', 'preferred_language',
  'occupation', 'referral_source', 'referred_by_patient_id', 'medical_notes', 'allergies', 'chronic_conditions',
  'current_medications', 'tags',
] as const;
export const PATIENT_UPDATABLE_FIELDS = PATIENT_CREATE_FIELDS.filter((f) => f !== 'branch_id');
