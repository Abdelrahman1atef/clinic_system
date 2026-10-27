import type { $Enums } from '@prisma/client';
import { body } from 'express-validator';
import { enumIn, clinicMoney, msg, optionalBoolean, uuidParam } from '../../shared/validation';
import { currencyCode } from '../../shared/currencies';
import { clinicDigits } from '../../shared/currency-context';
import { minorDigits } from '../../shared/currency-units';

/** 045 (§12 rule 36): a fee saved together with a new currency is checked in that currency's digits — the change applies to its own request. */
const digitsOfSave = (saved: Record<string, unknown> | undefined): number => {
  const code = currencyCode(saved?.currency);
  return code ? minorDigits(code) : clinicDigits();
};

/** Owner 2026-10-23 (MVP v1.37 §12 rule 34): the clinic's currency — any ISO 4217 code, sent in any case. */
export const currencyBody = body('currency')
  .optional({ values: 'null' })
  .custom((v) => currencyCode(v) !== null)
  .withMessage(msg('validation.invalid_value', 'currency'))
  .customSanitizer((v) => currencyCode(v));

/** 039 (MVP v1.35 §12 rule 33): how much of the check-in invoice admits the patient. */
const CHECKIN_PAYMENT_RULES: readonly $Enums.CheckinPaymentRule[] = ['full_share', 'any_amount'];

export const validateUpdateSettings = [
  body('vat_rate')
    .optional({ values: 'null' })
    .custom((v) => /^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 100)
    .withMessage(msg('validation.invalid_value', 'vat_rate'))
    .customSanitizer((v) => Number(String(v).trim())),
  optionalBoolean('vat_exempt_citizens').toBoolean(true),
  clinicMoney('default_new_consultation_fee', { digits: digitsOfSave }),
  clinicMoney('default_follow_up_fee', { digits: digitsOfSave }),
  body('payment_terms_days').optional({ values: 'null' }).isInt({ min: 0, max: 365 }).withMessage(msg('validation.invalid_value', 'payment_terms_days')).toInt(),
  // 037 (MVP v1.33 §12 rule 30): the maximum invoice discount in percent, or `null` for no cap.
  body('max_discount_pct')
    .optional({ values: 'undefined' })
    .custom((v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 100))
    .withMessage(msg('validation.invalid_value', 'max_discount_pct'))
    .customSanitizer((v) => (v === null ? null : Number(String(v).trim()))),
  // 039 (MVP v1.35 §12 rule 33): payment before the waiting room — the switch and the amount it waits for.
  optionalBoolean('checkin_payment_required').toBoolean(true),
  enumIn('checkin_payment_rule', CHECKIN_PAYMENT_RULES),
  currencyBody,
];

/** A fee is a money amount in the clinic currency's digits or `null` (back to the default; 045, §12 rule 36). */
const fee = (field: string) => clinicMoney(field, { nullable: true });

export const validateUpdateFees = [uuidParam('id'), fee('new_consultation_fee'), fee('follow_up_fee')];
