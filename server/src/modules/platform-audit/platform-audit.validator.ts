import { query } from 'express-validator';
import { msg } from '../../shared/validation';

const OUTCOMES = ['success', 'refused', 'failed'];

export const validateListAuditLogs = [
  query('admin').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'admin')),
  query('organization').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'organization')),
  query('action').optional().isString().isLength({ max: 80 }).withMessage(msg('validation.max_length', 'action', { max: 80 })),
  query('outcome').optional().isIn(OUTCOMES).withMessage(msg('validation.invalid_value', 'outcome')),
  query('from').optional().isISO8601().withMessage(msg('validation.invalid_value', 'from')).toDate(),
  query('to').optional().isISO8601().withMessage(msg('validation.invalid_value', 'to')).toDate(),
  query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('page_size').optional().isInt({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'page_size')).toInt(),
  query('format').optional().isIn(['csv']).withMessage(msg('validation.invalid_value', 'format')),
];
