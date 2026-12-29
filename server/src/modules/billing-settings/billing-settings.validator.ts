import type { $Enums } from '@prisma/client';
import { body } from 'express-validator';
import { enumIn, clinicMoney, clinicWholeMoney, msg, optionalBoolean, uuidParam } from '../../shared/validation';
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

/** A fee the clinic types is a whole number of its currency's units: `0` is free, and there is no price between 0 and 1 to charge. */
const WHOLE_FEE_MAX = 9999999999;

/**
 * Owner decision 2026-12-29: the follow-up ladder - one price per follow-up number, 1 to 20, each a whole number, no number twice.
 * `null` is refused rather than read as "clear": a clinic that wants no ladder sends an empty list, which is a decision, and a clinic
 * that sends nothing at all leaves the ladder it has.
 */
export const followUpFeesBody = body('follow_up_fees')
  .optional({ values: 'undefined' })
  .custom((rows: unknown) => {
    if (!Array.isArray(rows) || rows.length > 20) return false;
    const seen = new Set<number>();
    for (const row of rows) {
      const sequence = Number((row as { sequence?: unknown })?.sequence);
      const amount = String((row as { amount?: unknown })?.amount ?? '').trim();
      if (!Number.isInteger(sequence) || sequence < 1 || sequence > 20 || seen.has(sequence)) return false;
      seen.add(sequence);
      if (!/^\d{1,10}$/.test(amount) || Number(amount) > WHOLE_FEE_MAX) return false;
    }
    return true;
  })
  .withMessage(msg('validation.invalid_value', 'follow_up_fees'))
  .customSanitizer((rows: { sequence: unknown; amount: unknown }[]) =>
    rows.map((row) => ({ sequence: Number(row.sequence), amount: Number(String(row.amount).trim()) })).sort((a, b) => a.sequence - b.sequence),
  );

export const validateUpdateSettings = [
  body('vat_rate')
    .optional({ values: 'null' })
    .custom((v) => /^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()) && Number(v) <= 100)
    .withMessage(msg('validation.invalid_value', 'vat_rate'))
    .customSanitizer((v) => Number(String(v).trim())),
  optionalBoolean('vat_exempt_citizens').toBoolean(true),
  // 045 (§12 rule 36): a consultation fee keeps the rule it had - checked in the currency's digits, and in the digits of a currency the same request
  // changes to. The follow-up fee does not: it is whole wherever it is set, here and on the ladder's amounts, because a rule that holds in one place and
  // not its twin is a rule the next person will relax. The cost is named in #1128: in a three-decimal currency, a follow-up fee of 7.250 is impossible.
  clinicMoney('default_new_consultation_fee', { digits: digitsOfSave }),
  clinicWholeMoney('default_follow_up_fee'),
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
  // Owner decision 2026-12-29: the follow-up ladder is validated by its own chain (declared below, hoisted as a const binding used at
  // module load, so it is in place before the first request).
  followUpFeesBody,
];

/** A fee is a whole number of the clinic currency's units, or `null` (back to the default; 045, §12 rule 36). */
const fee = (field: string) => clinicMoney(field, { nullable: true });

export const validateUpdateFees = [uuidParam('id'), fee('new_consultation_fee'), fee('follow_up_fee')];
