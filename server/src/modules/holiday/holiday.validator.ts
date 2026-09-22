import { body, query } from 'express-validator';
import { msg, optionalBoolean, optionalString, requiredString, uuidParam } from '../../shared/validation';

export const validateHolidayId = [uuidParam('id')];

export const validateCreateHoliday = [
  uuidParam('branchId'),
  requiredString('name', 100),
  body('date').notEmpty().withMessage(msg('validation.required', 'date')).bail().isISO8601().withMessage(msg('validation.invalid_date', 'date')),
  optionalBoolean('is_recurring'),
  optionalString('notes', 1000),
];

export const validateListHolidays = [
  uuidParam('branchId'),
  query('from').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'from')).toDate(),
];
