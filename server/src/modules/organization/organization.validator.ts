import { body } from 'express-validator';
import { enumIn, msg, optionalEmail, optionalString, requiredString, uuidParam } from '../../shared/validation';
import { ORGANIZATION_STATUSES } from './organization.constants';

export const validateOrganizationId = [uuidParam('id')];

const OPTIONAL_FIELDS = [
  optionalString('name_ar', 255),
  optionalString('logo', 2048),
  optionalEmail('email'),
  optionalString('phone', 30),
  body('website').optional({ values: 'null' }).trim().isURL().withMessage(msg('validation.invalid_value', 'website')),
  optionalString('tax_id', 50),
  optionalString('license_number', 50),
  body('currency').optional().trim().isLength({ min: 3, max: 3 }).isAlpha().withMessage(msg('validation.invalid_value', 'currency')),
  optionalString('timezone', 64),
  enumIn('locale', ['en', 'ar']),
  enumIn('status', ORGANIZATION_STATUSES),
  optionalString('subscription_plan', 50),
  body('patient_number_prefix').optional({ values: 'null' }).matches(/^[A-Z0-9]{1,5}-$/).withMessage(msg('validation.invalid_value', 'patient_number_prefix')),
];

export const validateCreateOrganization = [requiredString('name', 255), ...OPTIONAL_FIELDS];

export const validateUpdateOrganization = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', 'name', { max: 255 })),
  ...OPTIONAL_FIELDS,
];

