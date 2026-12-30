import { body } from 'express-validator';
import { msg, optionalBoolean, requiredUserEmail, strongPassword, uuidBody } from '../../shared/validation';

export const validateLogin = [
  // 064 (owner 2026-12-30): the sign-in name is the identifier now. `email` is still accepted, so a client that has not
  // been updated — and every person who has no name yet — signs in exactly as before; one of the two must be there.
  body('identifier')
    .custom((value, { req }) => Boolean(String(value ?? req.body?.email ?? '').trim()))
    .withMessage(msg('validation.required', 'identifier')),
  // Only when a name was actually sent: a client that still sends `email` has no `identifier` at all, and validating its
  // length would refuse the request for a field it never used (the recovery proof signs in that way).
  body('identifier')
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', 'identifier'))
    .bail()
    .isLength({ min: 3, max: 255 })
    .withMessage(msg('validation.invalid_value', 'identifier')),
  // A string, like the platform sign-in's (a JSON object here once reached bcrypt and answered 500).
  body('password').isString().withMessage(msg('validation.required', 'password')).bail().notEmpty().withMessage(msg('validation.required', 'password')),
  // *Keep me signed in*: a preference for this device's session length, never a step of the sign-in. Absent means not ticked,
  // which is exactly today's session.
  optionalBoolean('remember_me'),
];

/** 026 (R1): the refresh token travels only in the `clinic_rt` cookie — no body to validate. */
export const validateRefresh = [];

/** 034: a hand-over code — 43 URL-safe base64 characters (32 random bytes). */
export const validateHandoff = [body('code').isString().matches(/^[A-Za-z0-9_-]{43}$/).withMessage(msg('validation.invalid_value', 'code'))];

export const validateLogout = [optionalBoolean('all')];

export const validateForgotPassword = [requiredUserEmail('email')];

export const validateResetPassword = [
  body('token').trim().notEmpty().withMessage(msg('validation.required', 'token')),
  strongPassword('newPassword'),
];

/** 026 (FR-005a): rule 7 complexity on the new password; the "different from current" check is the service's (422). */
export const validateChangePassword = [
  body('current_password').notEmpty().withMessage(msg('validation.required', 'current_password')),
  strongPassword('new_password'),
];

/** 035 (§6 rule 29): the chooser's single-use token (43 base64url characters) and the chosen membership. */
export const validateChoose = [
  body('token').isString().matches(/^[A-Za-z0-9_-]{43}$/).withMessage(msg('validation.invalid_value', 'token')),
  uuidBody('user_id'),
];

/** 035 (§6 rule 30): the membership to switch to. */
export const validateSwitch = [uuidBody('user_id')];
