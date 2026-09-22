import { query } from 'express-validator';
import { msg } from '../../shared/validation';

export const validateListServices = [
  query('status').optional({ values: 'null' }).isIn(['active', 'inactive']).withMessage(msg('validation.invalid_value', 'status')),
  query('q').optional({ values: 'null' }).trim().isLength({ max: 255 }).withMessage(msg('validation.max_length', 'q', { max: 255 })),
];
