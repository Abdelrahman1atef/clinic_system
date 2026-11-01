import { body, query } from 'express-validator';
import { msg, reasonText, uuidParam, isTimeZone, strongPassword } from '../../shared/validation';
import { isWeakPassword } from '../../shared/weak-passwords';
import { currencyCode } from '../../shared/currencies';

const STATUSES = ['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'];
const TYPES = ['dental_clinic', 'clinic', 'medical_center', 'hospital', 'group'];

export const validateTenantId = [uuidParam('id')];

export const validateListTenants = [
  query('q').optional().isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
  query('status').optional().isIn(STATUSES).withMessage(msg('validation.invalid_value', 'status')),
  query('type').optional().isIn(TYPES).withMessage(msg('validation.invalid_value', 'type')),
  query('country').optional().isString().isLength({ min: 2, max: 2 }).withMessage(msg('validation.invalid_value', 'country')),
  query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('page_size').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'page_size')).toInt(),
  query('format').optional().isIn(['csv']).withMessage(msg('validation.invalid_value', 'format')),
];

export const validateUsageRange = [
  uuidParam('id'),
  query('from').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', 'from')),
  query('to').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', 'to')),
];

export const validateAuditPage = [uuidParam('id'), query('page').optional().isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'page')).toInt()];

/** Suspend, reactivate and cancel: a reason of 1–500 characters is required (MVP v1.22 §25 P10). */
export const validateLifecycle = [uuidParam('id'), reasonText('reason', 1, 500)];

/** Extending a trial (028): 1-90 days or an end date, and a reason. */
export const validateExtendTrial = [
  uuidParam('id'),
  reasonText('reason', 1, 500),
  body('days').optional().isInt({ min: 1, max: 90 }).withMessage(msg('validation.invalid_value', 'days')).toInt(),
  body('ends_at').optional().isISO8601().withMessage(msg('validation.invalid_value', 'ends_at')).toDate(),
  body().custom((value: { days?: unknown; ends_at?: unknown }) => (value.days === undefined) !== (value.ends_at === undefined)).withMessage(msg('validation.invalid_value', 'days')),
];

const SLUG =/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const text = (field: string, max: number, required: boolean) => {
  const chain = body(field);
  return (required ? chain.isString().trim().notEmpty().withMessage(msg('validation.required', field)) : chain.optional({ values: 'null' }).isString())
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));
};

/** Creating a clinic (MVP v1.22 §25 P15): names, slug, kind, country, currency, time zone, language, first branch and Owner. */
export const validateCreateTenant = [
  text('organization.name', 255, true),
  text('organization.name_ar', 255, false),
  body('organization.slug').isString().matches(SLUG).withMessage(msg('validation.invalid_value', 'organization.slug')),
  body('organization.type').isIn(TYPES).withMessage(msg('validation.invalid_value', 'organization.type')),
  body('organization.country').isString().matches(/^[A-Za-z]{2}$/).withMessage(msg('validation.invalid_value', 'organization.country')),
  // Audit C5-22: a real ISO 4217 code (as Billing settings accepts), sent in any case and stored upper-case - not any three letters.
  body('organization.currency')
    .custom((value) => currencyCode(value) !== null)
    .withMessage(msg('validation.invalid_value', 'organization.currency'))
    .customSanitizer((value) => currencyCode(value) ?? value),
  body('organization.timezone')
    .custom(isTimeZone)
    .withMessage(msg('validation.invalid_value', 'organization.timezone')),
  body('organization.locale').isIn(['ar', 'en']).withMessage(msg('validation.invalid_value', 'organization.locale')),
  text('branch.name', 255, true),
  body('branch.code').isString().trim().isLength({ min: 1, max: 20 }).withMessage(msg('validation.invalid_value', 'branch.code')),
  body('branch.country').isString().matches(/^[A-Za-z]{2}$/).withMessage(msg('validation.invalid_value', 'branch.country')),
  text('owner.first_name', 100, true),
  text('owner.last_name', 100, true),
  body('owner.email').isEmail().withMessage(msg('validation.invalid_email', 'owner.email')).isLength({ max: 255 }),
  // 049 (MVP v1.47 §5 SR8, §25 P15): "The owner also treats patients" — a strict yes / no.
  body('owner.is_provider').optional({ values: 'null' }).isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'owner.is_provider')),
  // Owner 2026-10-24 (MVP v1.39 §25 rule P61): a first-time password instead of the e-mailed link — rule 7 strength, never a
  // well-known one; the Owner must choose their own at the first sign-in (§6 rule 34).
  strongPassword('owner.temporary_password', true),
  body('owner.temporary_password')
    .optional({ values: 'null' })
    .custom((value: string) => !isWeakPassword(value))
    .withMessage(msg('errors.password_too_common', 'owner.temporary_password')),
  body('trial').optional().isBoolean().withMessage(msg('validation.invalid_value', 'trial')).toBoolean(),
  body('plan_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'plan_id')),
  body('lead_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'lead_id')),
  body('specialties').optional().isArray({ min: 1, max: 20 }).withMessage(msg('validation.invalid_value', 'specialties')),
  body('specialties.*.specialty_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'specialties')),
  body('specialties.*.is_primary').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'specialties')),
];
