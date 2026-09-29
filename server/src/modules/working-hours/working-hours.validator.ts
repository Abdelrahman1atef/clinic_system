import { body } from 'express-validator';
import { msg, optionalBoolean, timeString, uuidParam } from '../../shared/validation';

const dayOfWeek = (optional: boolean) => {
  const chain = body('day_of_week');
  return (optional ? chain.optional({ values: 'null' }) : chain.exists().withMessage(msg('validation.required', 'day_of_week')).bail())
    .isInt({ min: 0, max: 6 })
    .withMessage(msg('validation.invalid_value', 'day_of_week'))
    .toInt();
};

export const validateWorkingHoursId = [uuidParam('id')];

export const validateCreateWorkingHours = [
  uuidParam('branchId'),
  dayOfWeek(false),
  timeString('start_time'),
  timeString('end_time'),
  optionalBoolean('is_open'),
  timeString('break_start', true),
  timeString('break_end', true),
];

export const validateUpdateWorkingHours = [
  uuidParam('id'),
  optionalBoolean('apply_to_matching'),
  dayOfWeek(true),
  timeString('start_time', true),
  timeString('end_time', true),
  optionalBoolean('is_open'),
  timeString('break_start', true),
  timeString('break_end', true),
];

const isDay = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 6;

/** 015 R1: copy one day's ranges to 1–6 other days. */
export const validateCopyWorkingHours = [
  uuidParam('branchId'),
  body('from_day').custom(isDay).withMessage(msg('validation.invalid_value', 'from_day')),
  body('to_days')
    .isArray({ min: 1, max: 6 })
    .withMessage(msg('validation.invalid_value', 'to_days'))
    .bail()
    .custom((days: unknown[], { req }) => days.every(isDay) && new Set(days).size === days.length && !days.includes(req.body.from_day))
    .withMessage(msg('validation.invalid_value', 'to_days')),
];
