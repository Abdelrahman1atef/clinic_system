import { body, header, query } from 'express-validator';
import { clinicMoney, enumIn, msg, optionalString, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { NOTE_MAX, NOTE_MIN, RESOLUTIONS } from './cash-count.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

/** `GET /billing/cash-position?cashier_id=&branch_id=`. */
export const validatePosition = [optionalUuidQuery('cashier_id'), optionalUuidQuery('branch_id')];

/** `POST /cash-counts`: whose cash, where, what was counted and what was taken away (amounts in the currency's digits, 0 allowed). */
export const validateCount = [
  uuidBody('cashier_id'),
  uuidBody('branch_id'),
  clinicMoney('counted_amount', { optional: false }),
  clinicMoney('handed_over_amount', { optional: false }),
  optionalString('note', NOTE_MAX),
];

/** `GET /cash-counts`: cashier, branch, a period of local days, `open=true` for the unreviewed differences, a page. */
export const validateList = [
  optionalUuidQuery('cashier_id'),
  optionalUuidQuery('branch_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  query('open').optional().isBoolean().withMessage(msg('validation.invalid_value', 'open')).toBoolean(),
  ...pagination(),
];

export const validateId = [uuidParam('id')];

/** `POST /cash-counts/:id/review`: the decision and a mandatory note (3-300). */
export const validateReview = [uuidParam('id'), enumIn('resolution', RESOLUTIONS, false), reasonText('note', NOTE_MIN, NOTE_MAX)];

/** `POST /cash-counts/:id/void`: a mandatory reason (3-300). */
export const validateVoid = [uuidParam('id'), reasonText('reason', NOTE_MIN, NOTE_MAX)];

/** Reverse a recorded physical handover as a new immutable custody event. */
export const validateHandoverCorrection = [
  uuidParam('id'),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  body('reason').isString().bail().trim().isLength({ min: NOTE_MIN, max: NOTE_MAX }).withMessage(msg('validation.invalid_value', 'reason')),
];
