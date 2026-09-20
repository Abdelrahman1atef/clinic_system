import { body, query } from 'express-validator';
import {
  enumIn, msg, optionalEmail, optionalPastDate, optionalString, optionalStringArray, pagination, phone, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import { BLOOD_TYPE_LITERALS, GENDERS, PREFERRED_LANGUAGES, REFERRAL_SOURCES } from './patient.constants';

const optionalFields = [
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  optionalPastDate('date_of_birth'),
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
  ...optionalFields,
];

export const validateUpdatePatient = [
  uuidParam('id'),
  body('first_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'first_name', { max: 100 })),
  body('last_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'last_name', { max: 100 })),
  phone('phone', true),
  ...optionalFields,
];

export const validateListPatients = [...pagination()];

export const validateSearchPatient = [
  query('q').trim().notEmpty().withMessage(msg('validation.required', 'q')).bail()
    .isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
];
