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
  dayOfWeek(true),
  timeString('start_time', true),
  timeString('end_time', true),
  optionalBoolean('is_open'),
  timeString('break_start', true),
  timeString('break_end', true),
];
