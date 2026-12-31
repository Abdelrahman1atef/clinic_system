import { body, param } from 'express-validator';
import {
  enumIn, msg, optionalBoolean, optionalEmail, optionalPhone, optionalString, optionalText, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import { BRANCH_STATUSES, CALL_MODES } from './branch.constants';

/**
 * #1196: a branch phone sent as an empty string is stored as NULL, the same as a clear from the screen. Without this the two paths disagreed: the screen
 * sent null and the letterhead fell back to the clinic's number, while a direct caller sending '' stored an empty string and the document printed no
 * phone line at all (`??` does not fall back on '').
 */
const phone = body('phone')
  // `.optional()` belongs on this chain, not only on the format rule below it: the OpenAPI generator marks a field required when none of its chains calls
  // `.optional()`, so without it the published contract asked for a phone on POST and PUT /branches that the API has never required. `optionalPhone` is
  // still what refuses a bad number - this only says the field may be absent.
  .optional()
  .customSanitizer((value) => (typeof value === 'string' && value.trim() === '' ? null : value));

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
  optionalText('address', 1000),
  optionalString('city', 100),
  optionalString('state', 100),
  country,
  phone,
  optionalPhone('phone'),
  optionalEmail('email'),
  optionalBoolean('is_main'),
  enumIn('status', BRANCH_STATUSES),
  // #1196: the branch's own printed identity. `optionalText` is the organisation's own rule for these fields - blank clears to NULL, so "cleared it"
  // and "never set it" are one state and the resolver's fallback cannot be lied to by an empty string.
  optionalText('license_number', 50),
  optionalText('tax_id', 50),
  optionalText('payment_instructions', 255),
  optionalText('payment_instructions_ar', 255),
  optionalText('address_ar', 1000),
];

export const validateUpdateBranch = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', 'name', { max: 255 })),
  optionalString('name_ar', 255),
  body('code').optional().trim().isLength({ min: 1, max: 20 }).withMessage(msg('validation.max_length', 'code', { max: 20 })),
  optionalText('address', 1000),
  optionalString('city', 100),
  optionalString('state', 100),
  country,
  phone,
  optionalPhone('phone'),
  optionalEmail('email'),
  optionalBoolean('is_main'),
  enumIn('status', BRANCH_STATUSES),
  // 041 (MVP v1.40 §8 rule 26): table | sound | display.
  enumIn('call_mode', CALL_MODES),
  // #1196: the branch's own printed identity - the same rule as create, or the API contract disagrees with itself between the two.
  optionalText('license_number', 50),
  optionalText('tax_id', 50),
  optionalText('payment_instructions', 255),
  optionalText('payment_instructions_ar', 255),
  optionalText('address_ar', 1000),
];

/**
 * 079 WP-12 T079-01: a branch's specialty set. `specialty_ids` is the whole set (an empty array clears it, which means the
 * branch inherits the clinic's), so there is no patch shape here - a partial list would be a second way to say the same
 * thing and the two would drift.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const validateBranchSpecialtyQuery = [param('branchId').isUUID().withMessage(msg('validation.invalid_uuid', 'branchId'))];

export const validateSetBranchSpecialties = [
  param('branchId').isUUID().withMessage(msg('validation.invalid_uuid', 'branchId')),
  body('specialty_ids')
    .isArray({ max: 50 })
    .withMessage(msg('validation.invalid_value', 'specialty_ids'))
    .custom((ids: unknown[]) => ids.every((id) => typeof id === 'string' && UUID.test(id)))
    .withMessage(msg('validation.invalid_uuid', 'specialty_ids')),
];
