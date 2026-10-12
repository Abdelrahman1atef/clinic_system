import { query } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';

const STATUSES = ['trialing', 'active', 'past_due', 'suspended', 'cancelled'];
const TYPES = ['dental_clinic', 'clinic', 'medical_center', 'hospital', 'group'];

export const validateTenantId = [uuidParam('id')];

export const validateListTenants = [
  query('q').optional().isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
  query('status').optional().isIn(STATUSES).withMessage(msg('validation.invalid_value', 'status')),
  query('type').optional().isIn(TYPES).withMessage(msg('validation.invalid_value', 'type')),
  query('country').optional().isString().isLength({ min: 2, max: 2 }).withMessage(msg('validation.invalid_value', 'country')),
  query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('page_size').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'page_size')).toInt(),
  query('format').optional().isIn(['csv']).withMessage(msg('validation.invalid_value', 'format')),
];

export const validateUsageRange = [
  uuidParam('id'),
  query('from').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', 'from')),
  query('to').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', 'to')),
];

export const validateAuditPage = [uuidParam('id'), query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt()];

/** Suspend, reactivate and cancel: a reason of 1–500 characters is required (MVP v1.22 §25 P10). */
export const validateLifecycle = [uuidParam('id'), reasonText('reason', 1, 500)];
