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
