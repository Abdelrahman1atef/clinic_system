import { body, param, query } from 'express-validator';
import {
  enumIn, expectedUpdatedAt, msg, optionalEmail, optionalString, optionalStringArray, pagination, phone, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import {
  ALLERGY_STATUSES, BLOOD_TYPE_LITERALS, GENDERS, NATIONAL_ID_TYPES, PATIENT_STATUS_FILTERS, PREFERRED_LANGUAGES, PREGNANCY_STATUSES, REFERRAL_SOURCES,
  TOOTH_HISTORY_KINDS,
} from './patient.constants';
import { MAX_TIMELINE_LIMIT, decodeCursor } from '../../shared/timeline-page';
import { isValidToothNumber } from '../../shared/teeth';
import { FILE_TYPES } from '../../shared/coverage';
import { addDays, isoDate } from '../../shared/time';

/**
 * 048 (MVP v1.46 §7 `date_of_birth` row): a coarse bound only — not after tomorrow in UTC. The clinics' time zones are
 * UTC+2 to UTC+4 (`shared/operating-countries.ts`), so the clinic's today is never later; the exact check against the
 * organisation's own day is the service's (`patient.service.ts` `assertBirthDateNotAfterToday`).
 */
const notAfterUtcTomorrow = (value: string) => {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && isoDate(date) <= addDays(isoDate(new Date()), 1);
};

/** Date of birth is required to register a patient (age drives the chart type and minor rules); an update may omit it but never blank it. */
const requiredPastDate = (field: string) =>
  body(field)
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isISO8601()
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .custom(notAfterUtcTomorrow)
    .withMessage(msg('validation.future_date', field))
    .toDate();

const optionalFields = [
  optionalString('middle_name', 100),
  optionalString('middle_name_ar', 100),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  enumIn('gender', GENDERS),
  optionalString('national_id', 50),
  // 037 (MVP v1.33 §7 rule 13): national ID, Iqama, passport or border number; `null` clears it.
  enumIn('national_id_type', NATIONAL_ID_TYPES),
  // 021 US18 (MVP v1.16 §7): a country code; whether it is on the ISO list is the service's (422 patient.nationality_unknown).
  body('nationality').optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', 'nationality')).bail().trim().toUpperCase(),
  phone('phone_secondary', true),
  phone('whatsapp_number', true),
  optionalEmail('email'),
  optionalString('address', 1000),
  optionalString('city', 100),
  optionalString('country', 100),
  enumIn('blood_type', BLOOD_TYPE_LITERALS),
  optionalString('emergency_contact_name', 150),
  phone('emergency_contact_phone', true),
  optionalString('emergency_contact_relation', 50),
  enumIn('preferred_language', PREFERRED_LANGUAGES),
  optionalString('occupation', 100),
  enumIn('referral_source', REFERRAL_SOURCES),
  uuidBody('referred_by_patient_id', true),
  optionalString('medical_notes', 5000),
  optionalStringArray('allergies'),
  optionalStringArray('chronic_conditions'),
  optionalStringArray('current_medications'),
  optionalStringArray('tags'),
  // 026 (D21, FR-048): the clinic's old file number — trimmed, ≤ 50 (`patient.rules.ts` `checkOptionalString`).
  optionalString('previous_file_number', 50),
  // 053 phase 1b (MVP v1.51 §7, §28 RX21): the allergy status (the service reconciles it with the list — 422 for *No known
  // allergies* with allergies) and the pregnancy flag (female patients; the day it was recorded is not after the clinic's today,
  // checked exactly by the service — `patient.rules.ts` `checkPregnancy`).
  enumIn('allergy_status', ALLERGY_STATUSES),
  enumIn('pregnancy_status', PREGNANCY_STATUSES),
  body('pregnancy_status_on')
    .optional({ values: 'null' })
    .isISO8601()
    .withMessage(msg('validation.invalid_date', 'pregnancy_status_on'))
    .bail()
    .custom(notAfterUtcTomorrow)
    .withMessage(msg('validation.future_date', 'pregnancy_status_on'))
    .toDate(),
  body('pregnancy_due_on').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'pregnancy_due_on')).toDate(),
];

export const validatePatientId = [uuidParam('id')];

export const validateCreatePatient = [
  uuidBody('branch_id'),
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  phone('phone'),
  requiredPastDate('date_of_birth'),
  body('gender').notEmpty().withMessage(msg('validation.required', 'gender')).bail().isIn(GENDERS as unknown as string[]).withMessage(msg('validation.invalid_value', 'gender', { values: GENDERS.join(', ') })),
  ...optionalFields,
];

export const validateUpdatePatient = [
  uuidParam('id'),
  expectedUpdatedAt(),
  // 013 B008-2: absent = unchanged; a sent value (even null/'') must be valid — these columns are required.
  body('first_name').optional().trim().notEmpty().withMessage(msg('validation.required', 'first_name')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'first_name', { max: 100 })),
  body('last_name').optional().trim().notEmpty().withMessage(msg('validation.required', 'last_name')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'last_name', { max: 100 })),
  phone('phone', 'when-present'),
  body('date_of_birth').optional().notEmpty().withMessage(msg('validation.required', 'date_of_birth')).bail().isISO8601().withMessage(msg('validation.invalid_date', 'date_of_birth')).bail().custom(notAfterUtcTomorrow).withMessage(msg('validation.future_date', 'date_of_birth')).toDate(),
  // Gender is required to register (MVP v1.14); an update may omit it but never blank it.
  body('gender').optional().notEmpty().withMessage(msg('validation.required', 'gender')),
  ...optionalFields,
];

/** The optional branch filter of the list and the quick search (the service refuses another organisation's branch). */
const branchFilter = () => query('branch_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id'));

export const validateListPatients = [branchFilter(), ...pagination()];

export const validateDuplicates = [
  query('phone').trim().notEmpty().withMessage(msg('validation.required', 'phone')),
  query('first_name').trim().notEmpty().withMessage(msg('validation.required', 'first_name')),
  query('last_name').trim().notEmpty().withMessage(msg('validation.required', 'last_name')),
  // Audit CLN-09: the same national ID, or the same Arabic name and date of birth, also offers a file.
  query('national_id').optional({ values: 'falsy' }).trim().isLength({ max: 30 }).withMessage(msg('validation.max_length', 'national_id', { max: 30 })),
  query('first_name_ar').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'first_name_ar', { max: 100 })),
  query('last_name_ar').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'last_name_ar', { max: 100 })),
  query('date_of_birth').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'date_of_birth')),
];

/** MVP v1.16 §7 rule 11 (021 research R5): `limit` 1–100 (`take` its alias), `before` a cursor this API gave. */
const timelineLimit = (field: 'limit' | 'take') =>
  query(field).optional().isInt({ min: 1, max: MAX_TIMELINE_LIMIT }).withMessage(msg('validation.invalid_value', field)).toInt();

export const validateTimeline = [
  uuidParam('id'),
  query('types').optional({ values: 'null' }).isString().matches(/^[a-z_,]+$/).withMessage(msg('validation.invalid_value', 'types')),
  timelineLimit('limit'),
  timelineLimit('take'),
  query('before').optional().custom((value: unknown) => decodeCursor(value) !== null).withMessage(msg('validation.invalid_value', 'before')),
];

export const validatePatientAppointments = [uuidParam('id'), ...pagination()];

/**
 * MVP v1.16 §7 rule 10 (021 contracts): the tooth is a stored number — Universal 1–32 or FDI 51–55, 61–65, 71–75,
 * 81–85 — and `kinds` a comma list of known kinds. The route answers 422 for either.
 */
export const validateToothHistory = [
  uuidParam('id'),
  param('toothNumber')
    .isInt({ min: 1, max: 85 })
    .withMessage(msg('validation.invalid_tooth_number', 'toothNumber'))
    .bail()
    .toInt()
    .custom((value: number) => isValidToothNumber(value))
    .withMessage(msg('validation.invalid_tooth_number', 'toothNumber')),
  query('kinds')
    .optional({ values: 'null' })
    .isString()
    .custom((value: string) =>
      value
        .split(',')
        .map((kind) => kind.trim())
        .filter(Boolean)
        .every((kind) => (TOOTH_HISTORY_KINDS as readonly string[]).includes(kind))
    )
    .withMessage(msg('validation.invalid_value', 'kinds', { values: TOOTH_HISTORY_KINDS.join(', ') })),
];

const age = (field: string) => body(field).optional({ values: 'null' }).isInt({ min: 0, max: 130 }).withMessage(msg('validation.invalid_value', field)).toInt();

export const validateAdvancedSearch = [
  uuidBody('branch_id', true),
  body('q').optional({ values: 'null' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
  optionalStringArray('tags'),
  enumIn('gender', GENDERS),
  enumIn('status', PATIENT_STATUS_FILTERS),
  optionalString('city', 100),
  enumIn('referral_source', REFERRAL_SOURCES),
  age('min_age'),
  age('max_age'),
  // 021 US21 (§7 rule 14, R36):
  body('nationality').optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', 'nationality')).bail().trim().toUpperCase(),
  enumIn('file_type', FILE_TYPES),
  uuidBody('insurance_company_id', true),
  body('last_visit_from').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'last_visit_from')),
  body('last_visit_to').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'last_visit_to')),
  body('skip').optional({ values: 'null' }).isInt({ min: 0 }).withMessage(msg('validation.invalid_value', 'skip')).toInt(),
  body('take').optional({ values: 'null' }).isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')).toInt(),
];

export const validateSearchPatient = [
  branchFilter(),
  query('q').trim().notEmpty().withMessage(msg('validation.required', 'q')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
];

/** 021 US18 (MVP v1.16 §7 rule 12): the multipart `file` of a photo upload (read by `uploadImage` before this chain runs). */
export const validatePhotoUpload = [uuidParam('id'), body('file').custom((_value, { req }) => !!req.file).withMessage(msg('image.file_required', 'file'))];
