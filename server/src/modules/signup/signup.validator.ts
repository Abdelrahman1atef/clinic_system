import { body } from 'express-validator';
import { msg, optionalString, requiredString, requiredUserEmail, strongPassword } from '../../shared/validation';
import { isWeakPassword } from '../../shared/weak-passwords';
import { OPERATING_COUNTRY_CODES } from '../../shared/operating-countries';

/** 031 (MVP v1.26 §26 G21; contracts/public-api.md): the sign-up form's checks — field names, never the values. */
export const validateSignup = [
  requiredString('clinic_name', 150),
  optionalString('clinic_name_ar', 150),
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  requiredUserEmail('email'),
  body('phone').isString().withMessage(msg('validation.required', 'phone')).bail().trim().isLength({ min: 6, max: 30 }).withMessage(msg('validation.phone_format', 'phone')),
  strongPassword('password'),
  body('password').custom((value: string) => !isWeakPassword(String(value ?? ''))).withMessage(msg('errors.password_too_common', 'password')),
  body('country').isString().bail().trim().toUpperCase().isIn(OPERATING_COUNTRY_CODES).withMessage(msg('errors.signup_country', 'country')),
  requiredString('city', 100),
  requiredString('specialty', 60),
  body('terms_version').isString().withMessage(msg('validation.required', 'terms_version')),
  body('accept_terms').custom((value) => value === true).withMessage(msg('errors.signup_accept_terms', 'accept_terms')),
  body('language').optional({ values: 'null' }).isIn(['ar', 'en']).withMessage(msg('validation.invalid_value', 'language')),
  body('attribution').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'attribution')),
  // 049 (MVP v1.47 §5 SR8, §26 G21): "Do you also treat patients?" — a strict yes / no (the page asks it; older pages omit it).
  body('owner_is_provider').optional({ values: 'null' }).isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'owner_is_provider')),
];

export const validateResend = [requiredUserEmail('email')];

export const validateVerify = [body('token').isString().withMessage(msg('validation.required', 'token')).bail().isLength({ min: 20, max: 200 }).withMessage(msg('errors.signup_token_invalid', 'token'))];
