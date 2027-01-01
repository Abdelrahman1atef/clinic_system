import { body, query } from 'express-validator';
import { moneyBody, msg, reasonText, uuidParam } from '../../shared/validation';

/** 032 (contracts/platform-api.md): the console's billing inputs — every change carries a reason of 3–300 characters. */
const CYCLES = ['monthly', 'yearly'];
const PAGE = [
  query('page').optional().isInt({ min: 1, max: 10_000 }).withMessage(msg('validation.invalid_value', 'page')).toInt(),
  query('take').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')).toInt(),
];
const reason = reasonText('reason', 3, 300);
const planChoice = [
  body('plan_id').isUUID().withMessage(msg('validation.invalid_uuid', 'plan_id')),
  body('cycle').isIn(CYCLES).withMessage(msg('validation.invalid_value', 'cycle')),
];

export const validateListSubscriptions = [
  ...PAGE,
  query('status').optional().isIn(['incomplete', 'active', 'past_due', 'unpaid', 'canceled']).withMessage(msg('validation.invalid_value', 'status')),
  query('plan').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'plan')),
  query('cycle').optional().isIn(CYCLES).withMessage(msg('validation.invalid_value', 'cycle')),
  query('method').optional().isIn(['card', 'bank_transfer']).withMessage(msg('validation.invalid_value', 'method')),
  query('renewal_before').optional().isISO8601().withMessage(msg('validation.invalid_value', 'renewal_before')).toDate(),
  query('dunning').optional().isBoolean().withMessage(msg('validation.invalid_value', 'dunning')).toBoolean(),
  query('q').optional().isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'q', { max: 100 })),
  query('organization_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'organization_id')),
];

export const validateListInvoices = [
  ...PAGE,
  query('status').optional().isIn(['draft', 'issued', 'paid', 'void']).withMessage(msg('validation.invalid_value', 'status')),
  query('einvoice_status').optional().isIn(['pending', 'cleared', 'reported', 'rejected']).withMessage(msg('validation.invalid_value', 'einvoice_status')),
  query('organization_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'organization_id')),
  query('from').optional().isISO8601().withMessage(msg('validation.invalid_value', 'from')).toDate(),
  query('to').optional().isISO8601().withMessage(msg('validation.invalid_value', 'to')).toDate(),
];

export const validateId = [uuidParam('id')];
export const validateBankTransfer = [uuidParam('id'), ...planChoice, body('method').equals('bank_transfer').withMessage(msg('validation.invalid_value', 'method')), reason];
export const validateChangePlan = [uuidParam('id'), ...planChoice, body('effective').isIn(['now', 'renewal']).withMessage(msg('validation.invalid_value', 'effective')), reason];
export const validateReasonOnly = [uuidParam('id'), reason];

/** T141-01: the assisted sale - a support session, who accepted it, the collection's reference, and one line per capability with the agreed price. */
export const validateStoreSale = [
  uuidParam('id'),
  body('support_session_id').isUUID().withMessage(msg('validation.invalid_uuid', 'support_session_id')),
  body('accepted_by').isString().trim().isLength({ min: 2, max: 200 }).withMessage(msg('validation.invalid_value', 'accepted_by')),
  body('proof').isString().trim().isLength({ min: 2, max: 100 }).withMessage(msg('validation.invalid_value', 'proof')),
  reason,
  body('lines').isArray({ min: 1, max: 20 }).withMessage(msg('validation.invalid_value', 'lines')),
  body('lines.*.module_key').isString().trim().isLength({ min: 3, max: 80 }).withMessage(msg('validation.invalid_value', 'module_key')),
  // At least one minor unit: a zero-priced line would record a paid invoice and a grant for nothing.
  body('lines.*.amount').isString().matches(/^(?!0+(\.0{1,2})?$)\d{1,9}(\.\d{1,2})?$/).withMessage(msg('validation.invalid_value', 'amount')),
  body('lines.*.ends_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_value', 'ends_at')).toDate(),
];
export const validateMarkPaid = [
  uuidParam('id'),
  body('reference').isString().trim().isLength({ min: 2, max: 100 }).withMessage(msg('validation.invalid_value', 'reference')),
  body('received_at').optional().isISO8601().withMessage(msg('validation.invalid_value', 'received_at')).toDate(),
  reason,
];
export const validateRefund = [uuidParam('id'), moneyBody('amount', false), reason];

export const validateRevenue = [
  query('from').optional().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage(msg('validation.invalid_value', 'from')),
  query('to').optional().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage(msg('validation.invalid_value', 'to')),
  query('plan').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'plan')),
];
