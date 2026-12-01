import type * as patientsApi from '../../api/patients';
import { localToday } from '../../utils/date';

/** Values of the registration/edit form (013 B008-2, research R12) — lists are comma-separated text. */
export interface PatientFormValues {
  first_name: string;
  /** Optional second name (first · second · family). */
  middle_name: string;
  last_name: string;
  phone: string;
  email: string;
  date_of_birth: string;
  /** '' = not specified (013 B001-2 — no preset). */
  gender: patientsApi.Gender | '';
  /** 021 US18: ISO 3166-1 alpha-2 code, '' = none. */
  nationality: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  allergies: string;
  chronic_conditions: string;
  current_medications: string;
  tags: string;
  /** MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): free text, shown as an alert wherever allergies are. */
  medical_notes: string;
  /** 026 (D21, FR-048): the clinic's old file number. */
  previous_file_number: string;
  /** 037 (MVP v1.33 §7 rule 13): the names as on the national ID (never translated), the ID number and its document. */
  first_name_ar: string;
  middle_name_ar: string;
  last_name_ar: string;
  national_id: string;
  /** '' = not given. */
  national_id_type: patientsApi.NationalIdType | '';
  /**
   * 053 phase 1b (MVP v1.51 §7, §28 RX21): `none_known` = *No known allergies* (an empty list only); '' = the server keeps the
   * status with the list (`listed` / `unknown`).
   */
  allergy_status: 'none_known' | '';
  /** 053 phase 1b (RX21): a female patient's flag ('' = none), the day it was recorded and the expected due date (`YYYY-MM-DD`). */
  pregnancy_status: patientsApi.PregnancyStatus | '';
  pregnancy_status_on: string;
  pregnancy_due_on: string;
}

export const EMPTY_PATIENT_FORM: PatientFormValues = {
  first_name: '',
  middle_name: '',
  last_name: '',
  phone: '',
  email: '',
  date_of_birth: '',
  gender: '',
  nationality: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  allergies: '',
  chronic_conditions: '',
  current_medications: '',
  tags: '',
  medical_notes: '',
  previous_file_number: '',
  first_name_ar: '',
  middle_name_ar: '',
  last_name_ar: '',
  national_id: '',
  national_id_type: '',
  allergy_status: '',
  pregnancy_status: '',
  pregnancy_status_on: '',
  pregnancy_due_on: '',
};

const LIST_FIELDS = ['allergies', 'chronic_conditions', 'current_medications', 'tags'] as const;
type ListField = (typeof LIST_FIELDS)[number];
const isListField = (field: string): field is ListField => (LIST_FIELDS as readonly string[]).includes(field);

// The form's legacy comma-separated values still work with catalogue labels containing commas.
export const joinList = (values: string[]) =>
  values.some((value) => value.includes(',')) ? `\u0000${values.join('\u0000')}` : values.join(', ');

export const splitList = (value: string) =>
  (value.startsWith('\u0000') ? value.slice(1).split('\u0000') : value.split(','))
    .map((v) => v.trim())
    .filter(Boolean);

const toIsoDate = (date: string) => new Date(date).toISOString();

/**
 * 048 (MVP v1.46 §7 `date_of_birth` row): a typed `YYYY-MM-DD` after the clinic's today (the device's calendar day, as every
 * date field's `max`) — compared as text, so no time zone moves it. Empty is not after today.
 */
export const isAfterToday = (value: string, today: string = localToday()): boolean => value !== '' && value > today;

/** Stored patient → form values. */
export const toFormValues = (p: patientsApi.Patient): PatientFormValues => ({
  first_name: p.first_name,
  middle_name: p.middle_name ?? '',
  last_name: p.last_name,
  phone: p.phone,
  email: p.email ?? '',
  date_of_birth: p.date_of_birth ? p.date_of_birth.slice(0, 10) : '',
  gender: p.gender ?? '',
  nationality: p.nationality ?? '',
  emergency_contact_name: p.emergency_contact_name ?? '',
  emergency_contact_phone: p.emergency_contact_phone ?? '',
  allergies: joinList(p.allergies ?? []),
  chronic_conditions: joinList(p.chronic_conditions ?? []),
  current_medications: (p.current_medications ?? []).join(', '),
  tags: (p.tags ?? []).join(', '),
  medical_notes: p.medical_notes ?? '',
  previous_file_number: p.previous_file_number ?? '',
  first_name_ar: p.first_name_ar ?? '',
  middle_name_ar: p.middle_name_ar ?? '',
  last_name_ar: p.last_name_ar ?? '',
  national_id: p.national_id ?? '',
  national_id_type: p.national_id_type ?? '',
  allergy_status: p.allergy_status === 'none_known' ? 'none_known' : '',
  pregnancy_status: p.pregnancy_status ?? '',
  pregnancy_status_on: p.pregnancy_status_on ? p.pregnancy_status_on.slice(0, 10) : '',
  pregnancy_due_on: p.pregnancy_due_on ? p.pregnancy_due_on.slice(0, 10) : '',
});

/** Registration payload: blanks are left out (the patient simply has no value), lists are split. */
export const toCreateInput = (v: PatientFormValues, branch_id: string): patientsApi.CreatePatientInput => ({
  branch_id,
  first_name: v.first_name,
  middle_name: v.middle_name || undefined,
  last_name: v.last_name,
  phone: v.phone,
  gender: v.gender || undefined,
  nationality: v.nationality || undefined,
  email: v.email || undefined,
  date_of_birth: v.date_of_birth ? toIsoDate(v.date_of_birth) : undefined,
  emergency_contact_name: v.emergency_contact_name || undefined,
  emergency_contact_phone: v.emergency_contact_phone || undefined,
  allergies: splitList(v.allergies),
  chronic_conditions: splitList(v.chronic_conditions),
  current_medications: splitList(v.current_medications),
  tags: splitList(v.tags),
  medical_notes: v.medical_notes.trim() || undefined,
  previous_file_number: v.previous_file_number || undefined,
  first_name_ar: v.first_name_ar || undefined,
  middle_name_ar: v.middle_name_ar || undefined,
  last_name_ar: v.last_name_ar || undefined,
  national_id: v.national_id || undefined,
  national_id_type: v.national_id_type || undefined,
  // 053 phase 1b (RX21): *No known allergies* only with an empty list; the pregnancy flag for a female patient only.
  allergy_status: v.allergy_status === 'none_known' && splitList(v.allergies).length === 0 ? 'none_known' : undefined,
  ...(v.gender === 'female' && v.pregnancy_status
    ? {
        pregnancy_status: v.pregnancy_status,
        pregnancy_status_on: v.pregnancy_status_on || undefined,
        pregnancy_due_on: v.pregnancy_status === 'pregnant' ? v.pregnancy_due_on || undefined : undefined,
      }
    : {}),
});

/**
 * Edit payload: only the fields the user changed ("the later save wins field by field"). An emptied
 * optional field is sent as `null` (clear it), an emptied list as `[]`; required fields are sent as typed
 * and the server refuses an empty one on its field.
 */
export const changedFields = (initial: PatientFormValues, next: PatientFormValues): patientsApi.UpdatePatientInput => {
  const patch: patientsApi.UpdatePatientInput = {};
  const out = patch as Record<string, unknown>;
  for (const key of Object.keys(next) as (keyof PatientFormValues)[]) {
    const before = initial[key].trim();
    const after = next[key].trim();
    if (isListField(key)) {
      if (splitList(before).join('\u0000') !== splitList(after).join('\u0000')) out[key] = splitList(after);
      continue;
    }
    if (before === after) continue;
    if (key === 'first_name' || key === 'last_name' || key === 'phone') out[key] = next[key];
    else if (key === 'date_of_birth') out[key] = after ? toIsoDate(after) : null;
    else out[key] = after === '' ? null : next[key];
  }
  return patch;
};

/** 015 R11: turns the picker's query into a starting point — a phone number or a first/last name. */
export const prefillFromQuery = (query: string): Pick<PatientFormValues, 'first_name' | 'last_name' | 'phone'> => {
  const text = query.trim();
  if (!text) return { first_name: '', last_name: '', phone: '' };
  if (/^\+?[\d\s-]{3,}$/.test(text)) return { first_name: '', last_name: '', phone: text };
  const [first, ...rest] = text.split(/\s+/);
  return { first_name: first, last_name: rest.join(' '), phone: '' };
};
