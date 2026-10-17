import { body, param, query } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';
import { LIMIT_KEYS } from '../plan/plan.constants';

const TWO_YEARS_MS = 2 * 366 * 24 * 60 * 60 * 1000;

const limitParam = param('limit')
  .isIn([...LIMIT_KEYS])
  .withMessage(msg('validation.invalid_value', 'limit'));

export const validateTenantLimits = [uuidParam('id')];

/** `PUT /tenants/:id/limits/:limit`: a whole number ≥ 0 (or `null` = unlimited), a reason and an end in the next two years. */
export const validateSetOverride = [
  uuidParam('id'),
  limitParam,
  body('value')
    .custom((value: unknown) => value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER))
    .withMessage(msg('validation.invalid_value', 'value')),
  reasonText('reason', 3, 500),
  body('ends_at')
    .isISO8601()
    .withMessage(msg('validation.invalid_value', 'ends_at'))
    .bail()
    .toDate()
    .custom((value: Date) => value.getTime() > Date.now() && value.getTime() <= Date.now() + TWO_YEARS_MS)
    .withMessage(msg('validation.invalid_value', 'ends_at')),
];

export const validateRemoveOverride = [uuidParam('id'), limitParam, reasonText('reason', 3, 500)];

export const validateEnding = [query('days').optional().isInt({ min: 1, max: 365 }).withMessage(msg('validation.invalid_value', 'days')).toInt()];
