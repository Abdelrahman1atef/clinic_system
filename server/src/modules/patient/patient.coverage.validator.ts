import { body } from 'express-validator';
import { msg, optionalString, uuidBody, uuidParam } from '../../shared/validation';
import { COVERAGE_TEXT_MAX, FILE_TYPES, PERCENT_FIELDS } from '../../shared/coverage';
import { isoDate, parseDate } from '../../shared/time';

/**
 * MVP v1.16 §7 rule 13 — the shape of a coverage (400 when malformed). The rules of each file type (a discount needs
 * its percentage, insurance a company and the card expiry, percentages 0–100) are the service's: 422 per field.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day as `YYYY-MM-DD` (2027-02-30 is not one). */
const isCalendarDate = (value: unknown) => typeof value === 'string' && DATE.test(value) && isoDate(parseDate(value)) === value;

const percentage = (field: string) => body(field).optional({ values: 'null' }).isFloat().withMessage(msg('validation.invalid_value', field)).toFloat();

export const validateSaveCoverage = [
  uuidParam('id'),
  body('file_type')
    .exists({ values: 'null' })
    .withMessage(msg('validation.required', 'file_type'))
    .bail()
    .isIn(FILE_TYPES as unknown as string[])
    .withMessage(msg('validation.invalid_value', 'file_type', { values: FILE_TYPES.join(', ') })),
  ...PERCENT_FIELDS.map(percentage),
  uuidBody('insurance_company_id', true),
  ...Object.entries(COVERAGE_TEXT_MAX).map(([field, max]) => optionalString(field, max)),
  body('card_expiry').optional({ values: 'null' }).custom(isCalendarDate).withMessage(msg('validation.invalid_date', 'card_expiry')),
];
