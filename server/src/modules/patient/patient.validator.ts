import { body, query } from 'express-validator';
import {
  enumIn, msg, optionalEmail, optionalPastDate, optionalString, optionalStringArray, pagination, phone, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import { BLOOD_TYPE_LITERALS, GENDERS, PATIENT_STATUS_FILTERS, PREFERRED_LANGUAGES, REFERRAL_SOURCES } from './patient.constants';
import { MAX_TIMELINE_LIMIT, decodeCursor } from '../../shared/timeline-page';

/** Date of birth is required to register a patient (age drives the chart type and minor rules); an update may omit it but never blank it. */
const requiredPastDate = (field: string) =>
  body(field)
    .notEmpty()
    .withMessage(msg('validation.required', field))
    .bail()
    .isISO8601()
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .custom((value: string) => new Date(value).getTime() <= Date.now())
    .withMessage(msg('validation.future_date', field))
    .toDate();

const optionalFields = [
  optionalString('middle_name', 100),
  optionalString('middle_name_ar', 100),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  enumIn('gender', GENDERS),
  optionalString('national_id', 50),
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
  // 013 B008-2: absent = unchanged; a sent value (even null/'') must be valid — these columns are required.
  body('first_name').optional().trim().notEmpty().withMessage(msg('validation.required', 'first_name')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'first_name', { max: 100 })),
  body('last_name').optional().trim().notEmpty().withMessage(msg('validation.required', 'last_name')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'last_name', { max: 100 })),
  phone('phone', 'when-present'),
  body('date_of_birth').optional().notEmpty().withMessage(msg('validation.required', 'date_of_birth')).bail().isISO8601().withMessage(msg('validation.invalid_date', 'date_of_birth')).bail().custom((v: string) => new Date(v).getTime() <= Date.now()).withMessage(msg('validation.future_date', 'date_of_birth')).toDate(),
  // Gender is required to register (MVP v1.14); an update may omit it but never blank it.
  body('gender').optional().notEmpty().withMessage(msg('validation.required', 'gender')),
  ...optionalFields,
];

export const validateListPatients = [...pagination()];

export const validateDuplicates = [
  query('phone').trim().notEmpty().withMessage(msg('validation.required', 'phone')),
  query('first_name').trim().notEmpty().withMessage(msg('validation.required', 'first_name')),
  query('last_name').trim().notEmpty().withMessage(msg('validation.required', 'last_name')),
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
  body('skip').optional({ values: 'null' }).isInt({ min: 0 }).withMessage(msg('validation.invalid_value', 'skip')).toInt(),
  body('take').optional({ values: 'null' }).isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')).toInt(),
];

export const validateSearchPatient = [
  query('q').trim().notEmpty().withMessage(msg('validation.required', 'q')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
];
