import { body, type ValidationChain } from 'express-validator';
import { enumIn, msg, optionalEmail, optionalPhone, optionalString, uuidParam, isTimeZone } from '../../shared/validation';
import { FOLLOW_UP_WINDOW_DAYS, FREE_FOLLOW_UPS, PRESCRIPTION_PAPER_SIZES, WEEK_STARTS_ON } from './organization.constants';
import { currencyBody } from '../billing-settings/billing-settings.validator';

export const validateOrganizationId = [uuidParam('id')];

/**
 * A free-text field that clears when it is blank: an empty (or whitespace-only) string is stored as `null`, so "the clinic cleared it" and "the clinic never set
 * it" are one state and a blank field prints nothing.
 */
const optionalText = (field: string, max = 255): ValidationChain =>
  body(field)
    .optional({ values: 'null' })
    .customSanitizer((value) => (typeof value === 'string' ? value.trim() || null : value))
    .custom((value) => value === null || (typeof value === 'string' && value.length <= max))
    .withMessage(msg('validation.max_length', field, { max }));

// 021 (MVP v1.16 §5): no `logo` here — a free-text logo is refused by the service (422 organization.logo_upload_only).
const OPTIONAL_FIELDS = [
  optionalString('name_ar', 255),
  optionalEmail('email'),
  optionalPhone('phone'),
  body('website').optional({ values: 'null' }).trim().isURL().withMessage(msg('validation.invalid_value', 'website')),
  optionalString('tax_id', 50),
  optionalString('license_number', 50),
  // The clinic's own details at the foot of an invoice: a postal address and a payment instruction. Optional, and blank clears them.
  optionalText('address', 255),
  optionalText('payment_instructions', 255),
  // #466: the Arabic variants of the same two lines.
  optionalText('address_ar', 255),
  optionalText('payment_instructions_ar', 255),
  // MVP v1.37 §12 rule 34: any ISO 4217 code (the shared list), stored upper case.
  currencyBody,
  body('timezone').optional().custom(isTimeZone).withMessage(msg('validation.invalid_value', 'timezone')),
  enumIn('locale', ['en', 'ar']),
  // Owner decision 2026-12-22: the clinic's first day of the week - a day number 0 (Sunday) … 6 (Saturday).
  body('week_starts_on')
    .optional()
    .custom((value) => typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
    .withMessage(msg('validation.out_of_range', 'week_starts_on', WEEK_STARTS_ON))
    .bail()
    .isInt(WEEK_STARTS_ON)
    .withMessage(msg('validation.out_of_range', 'week_starts_on', WEEK_STARTS_ON))
    .toInt(),
  // 027: `status` and `subscription_plan` are platform-owned and no longer accepted here.
  body('patient_number_prefix').optional({ values: 'null' }).matches(/^[A-Z0-9]{1,5}-$/).withMessage(msg('validation.invalid_value', 'patient_number_prefix')),
  // 021 (MVP v1.16 §5, FR-122): a whole number of days, 1–365 — null is refused too (the column is NOT NULL).
  body('follow_up_window_days')
    .optional()
    .custom((value) => typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
    .withMessage(msg('validation.out_of_range', 'follow_up_window_days', FOLLOW_UP_WINDOW_DAYS))
    .bail()
    .isInt(FOLLOW_UP_WINDOW_DAYS)
    .withMessage(msg('validation.out_of_range', 'follow_up_window_days', FOLLOW_UP_WINDOW_DAYS))
    .toInt(),
  // 052 (MVP v1.50 §5, §9 rule 23): a whole number of free follow-ups, 1–20; null clears it (no limit).
  body('free_follow_ups')
    .optional({ values: 'null' })
    .custom((value) => typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
    .withMessage(msg('validation.out_of_range', 'free_follow_ups', FREE_FOLLOW_UPS))
    .bail()
    .isInt(FREE_FOLLOW_UPS)
    .withMessage(msg('validation.out_of_range', 'free_follow_ups', FREE_FOLLOW_UPS))
    .toInt(),
  // 021 (MVP v1.16, FR-070): off by default; turning it off hides voice dictation for every user.
  // 028 (rule 22): the Owner requires a second factor of every staff member.
  body('mfa_required_for_all').optional().isBoolean().withMessage(msg('validation.invalid_value', 'mfa_required_for_all')).toBoolean(),
  body('voice_dictation_enabled').optional().isBoolean().withMessage(msg('validation.invalid_value', 'voice_dictation_enabled')).toBoolean(),
  // 051 (MVP v1.49 §5, §9 rule 26): services need a diagnosis — off by default, the Owner's choice.
  body('services_need_diagnosis').optional().isBoolean().withMessage(msg('validation.invalid_value', 'services_need_diagnosis')).toBoolean(),
  // v1.63.10 (MVP §5, §9 rule 31): no service before the consultation is recorded - off by default.
  body('services_need_record').optional().isBoolean().withMessage(msg('validation.invalid_value', 'services_need_record')).toBoolean(),
  // 053 (MVP v1.51 §5, §28 RX15): A5 by default, A4 when the clinic prints on A4.
  enumIn('prescription_paper_size', PRESCRIPTION_PAPER_SIZES),
];

export const validateUpdateOrganization = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', 'name', { max: 255 })),
  ...OPTIONAL_FIELDS,
];

/** 021 US17: the multipart `file` (read by `uploadImage` before this chain runs); its format and size are the image helper's. */
export const validateLogoUpload = [uuidParam('id'), body('file').custom((_value, { req }) => !!req.file).withMessage(msg('image.file_required', 'file'))];

