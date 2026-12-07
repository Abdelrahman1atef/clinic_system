import { body, header, query, type ValidationChain } from 'express-validator';
import type { RequestHandler } from 'express';
import { clinicMoney, msg, optionalString, pagination, reasonText, uuidParam } from '../../shared/validation';

const selected = (field: string, value: string) => body(field).equals(value);
const settlementKey = () => header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/)
  .withMessage(msg('validation.invalid_value', 'Idempotency-Key'));

const validateDisposition = (): ValidationChain[] => [
  body('disposition').isObject().withMessage(msg('validation.invalid_value', 'disposition')),
  body('disposition.kind').if(body('disposition').exists()).custom((value) =>
    typeof value === 'string' && ['retain', 'refund', 'apply'].includes(value)).withMessage(msg('validation.invalid_value', 'disposition.kind')),
  body('disposition.allocations').if(selected('disposition.kind', 'refund')).isArray({ min: 1, max: 100 })
    .withMessage(msg('validation.invalid_value', 'disposition.allocations')),
  body('disposition.allocations.*.payment_id').isString().bail().isUUID()
    .withMessage(msg('validation.invalid_uuid', 'disposition.allocations.*.payment_id')),
  clinicMoney('disposition.allocations.*.amount', { optional: false }).bail()
    .custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'disposition.allocations.*.amount')),
  body('disposition.invoice_id').if(selected('disposition.kind', 'apply')).isString().bail().isUUID()
    .withMessage(msg('validation.invalid_uuid', 'disposition.invoice_id')),
  clinicMoney('disposition.amount'),
  body('disposition.amount').if(selected('disposition.kind', 'apply')).custom((value) => Number(value) > 0)
    .withMessage(msg('validation.invalid_value', 'disposition.amount')),
];

const returnSettlement = [settlementKey(), ...validateDisposition()];
export const validateReturnSettlement: RequestHandler = async (req, _res, next) => {
  if (req.body?.disposition !== undefined) {
    for (const chain of returnSettlement) await chain.run(req);
  }
  next();
};

export const validateSettlement = [
  uuidParam('id'),
  settlementKey(),
  body('source').isObject().withMessage(msg('validation.invalid_value', 'source')),
  body('source.kind').custom((value) => typeof value === 'string' && ['post_payment_discount', 'existing_credit'].includes(value))
    .withMessage(msg('validation.invalid_value', 'source.kind')),
  body('source').if(selected('source.kind', 'post_payment_discount')).custom(
    (source: { amount?: unknown; percentage?: unknown }) => Number(source.amount != null) + Number(source.percentage != null) === 1,
  ).withMessage(msg('validation.invalid_value', 'source')),
  clinicMoney('source.amount').bail()
    .custom((value) => value == null || Number(value) > 0).withMessage(msg('validation.invalid_value', 'source.amount')),
  body('source.percentage').if(selected('source.kind', 'post_payment_discount')).optional({ values: 'null' })
    .custom((value) => (typeof value === 'string' || typeof value === 'number') &&
      /^\d{1,3}(?:\.\d{1,3})?$/.test(String(value)) && Number(value) > 0 && Number(value) <= 100)
    .withMessage(msg('validation.invalid_value', 'source.percentage')),
  body('source.reason').if(selected('source.kind', 'post_payment_discount')).isString().bail().trim()
    .isLength({ min: 3, max: 500 }).withMessage(msg('validation.invalid_value', 'source.reason')),
  body('source.reason').if(selected('source.kind', 'existing_credit')).if(selected('disposition.kind', 'refund')).isString().bail().trim()
    .isLength({ min: 3, max: 500 }).withMessage(msg('validation.invalid_value', 'source.reason')),
  body('source.reason').if(selected('source.kind', 'existing_credit')).if(selected('disposition.kind', 'apply')).isString().bail().trim()
    .isLength({ min: 3, max: 500 }).withMessage(msg('validation.invalid_value', 'source.reason')),
  ...validateDisposition(),
];

export const validateDiscountQueue = [
  query('status').optional().isIn(['requested', 'approved', 'declined', 'withdrawn', 'expired', 'invalidated'])
    .withMessage(msg('validation.invalid_value', 'status')),
  ...pagination(),
];
export const validateDiscountApproval = [uuidParam('id'), optionalString('reason', 500)];
export const validateDiscountDecline = [uuidParam('id'), reasonText('reason')];
export const validateDiscountWithdrawal = [uuidParam('id'), optionalString('reason', 500)];
