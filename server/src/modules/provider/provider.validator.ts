import { body, query } from 'express-validator';
import { msg, timeString, uuidParam } from '../../shared/validation';

export const validateProviderId = [uuidParam('id')];

export const validateListProviders = [query('branch_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id'))];

export const validateGetSchedule = [uuidParam('id'), query('branch_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id'))];

export const validateSetSchedule = [
  uuidParam('id'),
  body('branch_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id')),
  body('entries').isArray().withMessage(msg('validation.invalid_value', 'entries')),
  body('entries.*.day_of_week').isInt({ min: 0, max: 6 }).withMessage(msg('validation.invalid_value', 'day_of_week')).toInt(),
  timeString('entries.*.start_time'),
  timeString('entries.*.end_time'),
  body('entries.*.slot_duration').optional({ values: 'null' }).isInt({ min: 5, max: 240 }).withMessage(msg('validation.invalid_value', 'slot_duration')).toInt(),
  body('entries.*.is_available').optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', 'is_available')).toBoolean(),
];
