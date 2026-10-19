import { body, query } from 'express-validator';
import { msg, optionalString, requiredString } from '../../shared/validation';

/**
 * 031 (contracts/public-api.md): the public forms' checks — field names only in the answers, never the submitted values
 * (G17). The bot check (`pow`) and the limits run before these.
 */
const COUNTRY = body('country').isString().withMessage(msg('validation.required', 'country')).bail().trim().toUpperCase().matches(/^[A-Z]{2}$/).withMessage(msg('validation.invalid_value', 'country'));
const LANGUAGE = body('language').optional({ values: 'null' }).isIn(['ar', 'en']).withMessage(msg('validation.invalid_value', 'language'));
const EMAIL = body('email').optional({ values: 'falsy' }).isString().bail().trim().isEmail().withMessage(msg('validation.invalid_email', 'email')).isLength({ max: 255 });
const PHONE = body('phone').optional({ values: 'falsy' }).isString().bail().trim().isLength({ min: 6, max: 30 }).withMessage(msg('validation.phone_format', 'phone'));
const CONTACT_CONSENT = body('consents.contact').custom((value) => value === true).withMessage(msg('errors.consent_required', 'consents.contact'));
const BOOL = (field: string) => body(field).optional({ values: 'null' }).isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', field));
const ATTRIBUTION = body('attribution').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'attribution'));
const ONE_CONTACT = body('phone').custom((_value, { req }) => Boolean(String(req.body?.phone ?? '').trim() || String(req.body?.email ?? '').trim())).withMessage(msg('errors.lead_contact_required', 'phone'));

export const validateSpecialtyRequest = [
  body('specialty').optional({ values: 'null' }).isString().bail().trim().isLength({ min: 1, max: 60 }).withMessage(msg('validation.invalid_value', 'specialty')),
  optionalString('specialty_text', 100),
  body('specialty_text').custom((value, { req }) => Boolean(String(value ?? '').trim() || String(req.body?.specialty ?? '').trim())).withMessage(msg('validation.required', 'specialty')),
  requiredString('name', 120),
  body('role').isIn(['owner', 'doctor', 'manager', 'other']).withMessage(msg('validation.invalid_value', 'role')),
  optionalString('clinic_name', 150),
  COUNTRY,
  optionalString('city', 100),
  PHONE,
  EMAIL,
  ONE_CONTACT,
  optionalString('need', 280),
  BOOL('design_partner'),
  CONTACT_CONSENT,
  BOOL('consents.marketing'),
  BOOL('consents.progress'),
  LANGUAGE,
  ATTRIBUTION,
];

export const validateDemoRequest = [
  requiredString('name', 120),
  requiredString('clinic_name', 150),
  body('role').isIn(['owner', 'doctor', 'manager', 'other']).withMessage(msg('validation.invalid_value', 'role')),
  requiredString('city', 100),
  COUNTRY,
  body('phone').isString().withMessage(msg('validation.required', 'phone')).bail().trim().isLength({ min: 6, max: 30 }).withMessage(msg('validation.phone_format', 'phone')),
  EMAIL,
  body('preferred_time').isIn(['morning', 'afternoon', 'evening', 'any']).withMessage(msg('validation.invalid_value', 'preferred_time')),
  body('channel').isIn(['call', 'whatsapp', 'video']).withMessage(msg('validation.invalid_value', 'channel')),
  body('specialty').optional({ values: 'null' }).isString().bail().trim().isLength({ max: 60 }),
  CONTACT_CONSENT,
  BOOL('consents.marketing'),
  LANGUAGE,
  ATTRIBUTION,
];

export const validateUnsubscribeQuery = [query('token').optional().isString().isLength({ max: 200 })];
export const validateUnsubscribe = [body('token').isString().withMessage(msg('validation.required', 'token')).bail().isLength({ min: 10, max: 200 }).withMessage(msg('validation.invalid_value', 'token'))];
