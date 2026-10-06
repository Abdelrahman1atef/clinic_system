import { body, query } from 'express-validator';
import { msg, optionalBoolean, optionalString, requiredString, uuidParam } from '../../shared/validation';
import { COMPANY_NAME_MAX } from './insurance-company.constants';

const active = () => optionalBoolean('is_active').toBoolean(true);

export const validateListCompanies = [
  query('include_inactive').optional().isBoolean().withMessage(msg('validation.invalid_value', 'include_inactive')).toBoolean(true),
];

export const validateCreateCompany = [requiredString('name', COMPANY_NAME_MAX), optionalString('name_ar', COMPANY_NAME_MAX), active()];

export const validateUpdateCompany = [
  uuidParam('id'),
  body('name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', 'name'))
    .bail()
    .isLength({ max: COMPANY_NAME_MAX })
    .withMessage(msg('validation.max_length', 'name', { max: COMPANY_NAME_MAX })),
  optionalString('name_ar', COMPANY_NAME_MAX),
  active(),
];
