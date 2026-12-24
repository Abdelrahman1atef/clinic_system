import { body, query } from 'express-validator';
import { enumIn, clinicMoney, msg, optionalBoolean, optionalString, requiredString, uuidParam } from '../../shared/validation';
import { DENTAL_KINDS, SERVICE_LINE_KINDS, SERVICE_STATUSES } from './service.constants';

export const validateListServices = [
  query('status').optional({ values: 'null' }).isIn(['active', 'inactive']).withMessage(msg('validation.invalid_value', 'status')),
  query('include_inactive').optional().isBoolean().withMessage(msg('validation.invalid_value', 'include_inactive')).toBoolean(true),
  query('category_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'category_id')),
  query('q').optional({ values: 'null' }).trim().isLength({ max: 255 }).withMessage(msg('validation.max_length', 'q', { max: 255 })),
];

const common = [
  optionalString('code', 30),
  optionalString('name_ar', 255),
  optionalString('description', 2000),
  optionalString('specialty', 50),
  // Owner decision 2026-12-24: the group two services share when they are one clinical choice per visit (`sedation`).
  optionalString('exclusive_group', 30),
  body('duration').optional({ values: 'null' }).isInt({ min: 1, max: 1440 }).withMessage(msg('validation.invalid_value', 'duration')).toInt(),
  clinicMoney('default_price'),
  enumIn('status', SERVICE_STATUSES),
  enumIn('line_kind', SERVICE_LINE_KINDS),
  optionalBoolean('vat_exempt').toBoolean(true),
  body('category_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'category_id')),
  enumIn('dental_kind', DENTAL_KINDS),
];

export const validateCreateService = [requiredString('name', 255), ...common];

export const validateUpdateService = [
  uuidParam('id'),
  body('name').optional().trim().notEmpty().withMessage(msg('validation.required', 'name')).bail().isLength({ max: 255 }).withMessage(msg('validation.max_length', 'name', { max: 255 })),
  ...common,
];

export const validateServiceId = [uuidParam('id')];

export const validateCopyFromBranch = [body('from_branch_id').isUUID().withMessage(msg('validation.invalid_uuid', 'from_branch_id'))];
