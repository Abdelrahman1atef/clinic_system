import { body } from 'express-validator';
import {
  enumIn, msg, optionalBoolean, optionalEmail, optionalPhone, optionalString, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import { BRANCH_STATUSES, CALL_MODES } from './branch.constants';

const country = body('country')
  .optional({ values: 'null' })
  .trim()
  .isLength({ min: 2, max: 2 })
  .isAlpha()
  .withMessage(msg('validation.invalid_value', 'country'));

export const validateBranchId = [uuidParam('id')];

export const validateCreateBranch = [
  uuidBody('organization_id', true), // ignored: the caller's organisation is used
  requiredString('name', 255),
  optionalString('name_ar', 255),
  requiredString('code', 20),
  optionalString('address', 1000),
  optionalString('city', 100),
  optionalString('state', 100),
  country,
  optionalPhone('phone'),
  optionalEmail('email'),
  optionalBoolean('is_main'),
  enumIn('status', BRANCH_STATUSES),
];

export const validateUpdateBranch = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', 'name', { max: 255 })),
  optionalString('name_ar', 255),
  body('code').optional().trim().isLength({ min: 1, max: 20 }).withMessage(msg('validation.max_length', 'code', { max: 20 })),
  optionalString('address', 1000),
  optionalString('city', 100),
  optionalString('state', 100),
  country,
  optionalPhone('phone'),
  optionalEmail('email'),
  optionalBoolean('is_main'),
  enumIn('status', BRANCH_STATUSES),
  // 041 (MVP v1.40 §8 rule 26): table | sound | display.
  enumIn('call_mode', CALL_MODES),
];
