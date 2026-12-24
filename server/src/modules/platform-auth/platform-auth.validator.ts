import { body, param } from 'express-validator';
import { msg, requiredEmail, strongPassword } from '../../shared/validation';
import { SECOND_FACTOR } from './platform-auth.constants';

const challengeToken = body('challenge_token')
  .isString()
  .withMessage(msg('validation.required', 'challenge_token'))
  .bail()
  .trim()
  .notEmpty()
  .withMessage(msg('validation.required', 'challenge_token'))
  .isLength({ max: 200 })
  .withMessage(msg('validation.max_length', 'challenge_token', { max: 200 }));

/** A 6-digit authenticator code; spaces are tolerated (authenticator apps group the digits). */
const codeField = (field: string, optional = false) => {
  const chain = optional ? body(field).optional({ values: 'falsy' }) : body(field);
  return chain
    .isString()
    .withMessage(msg('validation.required', field))
    .bail()
    .customSanitizer((value: string) => value.replace(/\s/g, ''))
    .matches(/^\d{6}$/)
    .withMessage(msg('errors.code_invalid', field));
};

export const validatePlatformLogin = [requiredEmail('email'), body('password').isString().notEmpty().withMessage(msg('validation.required', 'password'))];

export const validateFactorSetup = [challengeToken];

export const validateFactorConfirm = [challengeToken, codeField('code')];

export const validateFactorVerify = [
  challengeToken,
  codeField('code', true),
  body('recovery_code')
    .optional({ values: 'falsy' })
    .isString()
    .withMessage(msg('validation.required', 'recovery_code'))
    .bail()
    .isLength({ min: 8, max: 20 })
    .withMessage(msg('errors.code_invalid', 'recovery_code')),
  body().custom((value: { code?: string; recovery_code?: string }) => !!(value?.code || value?.recovery_code)).withMessage(msg('validation.required', 'code')),
];

/**
 * #694: the second factor is gone, so the window is opened by the password instead - the credential the operator still has and knows. Re-entering it
 * is a re-entry, not a sign-in: it creates no session, and the session that asks for it must be live already. The code field comes back with the flag.
 */
export const validateStepUp = SECOND_FACTOR
  ? [codeField('code')]
  : [body('password').isString().notEmpty().withMessage(msg('validation.required', 'password'))];

export const validatePlatformChangePassword = [
  body('current_password').isString().notEmpty().withMessage(msg('validation.required', 'current_password')),
  strongPassword('new_password'),
];

export const validateAcceptInvite = [
  body('token').isString().trim().notEmpty().withMessage(msg('validation.required', 'token')),
  strongPassword('password'),
];

/** The refresh token travels only in the cookie — nothing to validate. */
export const validatePlatformRefresh = [];

// ---- 028 US10: passkeys -----------------------------------------------------------------------------------------------

const responseObject = body('response').isObject().withMessage(msg('validation.required', 'response'));
const optionalChallengeToken = body('challenge_token').optional({ values: 'falsy' }).isString().isLength({ max: 200 }).withMessage(msg('validation.max_length', 'challenge_token', { max: 200 }));

export const validatePasskeyName = [
  body('name').isString().withMessage(msg('validation.required', 'name')).bail().trim().isLength({ min: 1, max: 60 }).withMessage(msg('validation.max_length', 'name', { max: 60 })),
  responseObject,
];
export const validatePasskeyId = [param('id').isUUID().withMessage(msg('validation.invalid_uuid', 'id'))];
export const validatePasskeyOptions = [optionalChallengeToken];
export const validatePasskeyVerify = [optionalChallengeToken, responseObject];

/** 030 (MVP v1.25 §3 T3): Light / Dark / System. */
export const validateTheme = [body('theme').isIn(['light', 'dark', 'system']).withMessage(msg('validation.invalid_value', 'theme'))];
