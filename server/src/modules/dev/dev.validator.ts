import { body } from 'express-validator';
import { msg } from '../../shared/validation';

/** Development only: the factor set-up challenge to skip (owner request 2026-10-24). */
export const validateSkipFactorSetup = [
  body('challenge_token').isString().withMessage(msg('validation.required', 'challenge_token')).bail().trim().notEmpty().withMessage(msg('validation.required', 'challenge_token')),
];

export const validateQuickLogin = [
  body('user_id')
    .notEmpty()
    .withMessage(msg('validation.required', 'user_id'))
    .bail()
    .isUUID()
    .withMessage(msg('validation.invalid_uuid', 'user_id')),
];

/** Feature 055: exactly one of a calendar date or a raw offset in milliseconds (±10 years at most). */
const MAX_OFFSET_MS = 10 * 366 * 86_400_000;
export const validateDevClock = [
  body('date')
    .optional()
    .isString()
    .withMessage(msg('validation.invalid_date', 'date'))
    .bail()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', 'date'))
    .bail()
    .custom((value: string) => new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value)
    .withMessage(msg('validation.invalid_date', 'date')),
  body('offset_ms')
    .optional()
    .isInt({ min: -MAX_OFFSET_MS, max: MAX_OFFSET_MS })
    .withMessage(msg('validation.invalid_value', 'offset_ms')),
  body().custom((value: { date?: unknown; offset_ms?: unknown }) => (value?.date === undefined) !== (value?.offset_ms === undefined)).withMessage(msg('validation.required', 'date')),
];
