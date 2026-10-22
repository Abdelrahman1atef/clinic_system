import { body } from 'express-validator';
import { moneyBody, msg, optionalBoolean, uuidParam } from '../../shared/validation';

export const validateUpdateSettings = [
  body('vat_rate')
    .optional({ values: 'null' })
    .custom((v) => /^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 100)
    .withMessage(msg('validation.invalid_value', 'vat_rate'))
    .customSanitizer((v) => Number(String(v).trim())),
  optionalBoolean('vat_exempt_citizens').toBoolean(true),
  moneyBody('default_new_consultation_fee'),
  moneyBody('default_follow_up_fee'),
  body('payment_terms_days').optional({ values: 'null' }).isInt({ min: 0, max: 365 }).withMessage(msg('validation.invalid_value', 'payment_terms_days')).toInt(),
  // 037 (MVP v1.33 §12 rule 30): the maximum invoice discount in percent, or `null` for no cap.
  body('max_discount_pct')
    .optional({ values: 'undefined' })
    .custom((v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 100))
    .withMessage(msg('validation.invalid_value', 'max_discount_pct'))
    .customSanitizer((v) => (v === null ? null : Number(String(v).trim()))),
];

/** A fee is a money amount or `null` (back to the default); `optional` without `null` so null passes through. */
const fee = (field: string) =>
  body(field)
    .optional({ values: 'undefined' })
    .custom((v) => v === null || (/^\d{1,10}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 9999999999.99))
    .withMessage(msg('validation.invalid_value', field))
    .customSanitizer((v) => (v === null ? null : Number(String(v).trim())));

export const validateUpdateFees = [uuidParam('id'), fee('new_consultation_fee'), fee('follow_up_fee')];
