import { body, header, query } from 'express-validator';
import { enumIn, clinicMoney, msg, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { INSURER_PAYMENT_METHODS } from './insurer-payment.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateReceivables = [uuidParam('id')];

/** `POST /insurer-payments`: the company, an amount above zero, the method and the allocations (none = on account). */
export const validateCreateInsurerPayment = [
  uuidBody('insurance_company_id'),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  enumIn('method', INSURER_PAYMENT_METHODS, false),
  body('payment_date').optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'payment_date')),
  body('reference_number').optional({ values: 'null' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'reference_number', { max: 100 })),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
  body('allocations').optional({ values: 'null' }).isArray({ max: 200 }).withMessage(msg('validation.invalid_value', 'allocations')),
  body('allocations.*.invoice_id').isUUID().withMessage(msg('validation.invalid_uuid', 'allocations')),
  clinicMoney('allocations.*.amount', { optional: false }),
  body('allocations.*.amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'allocations')),
];

/** `POST /insurer-payments/:id/reverse`: the reason (3-300 characters). */
export const validateReverseInsurerPayment = [uuidParam('id'), reasonText('reason', 3, 300)];

export const validateAdjudicateDenial = [
  uuidParam('invoiceId'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  enumIn('decision', ['await_appeal', 'appeal_upheld', 'transfer_to_patient', 'credit_loss', 'reprice_service'], false),
  uuidBody('resolves_adjudication_id', true),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  body('invoice_item_id').if(body('decision').equals('reprice_service')).isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_item_id')),
  body('invoice_item_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_item_id')),
  reasonText('payer_reason', 3, 500),
  body('contract_reference').trim().isLength({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'contract_reference')),
];

export const validateInsurerAdjudicationRequest = [
  uuidParam('invoiceId'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  enumIn('decision', ['await_appeal', 'appeal_upheld', 'transfer_to_patient', 'credit_loss', 'reprice_service'], false),
  uuidBody('resolves_adjudication_id', true),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  body('invoice_item_id').if(body('decision').equals('reprice_service')).isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_item_id')),
  body('invoice_item_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_item_id')),
  reasonText('payer_reason', 3, 500),
  body('contract_reference').trim().isLength({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'contract_reference')),
  reasonText('reason', 3, 500),
];

export const validateInsurerAllocationRequest = [
  uuidParam('id'),
  body('allocations').isArray({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'allocations')),
  body('allocations.*.invoice_id').isUUID().withMessage(msg('validation.invalid_uuid', 'allocations')),
  clinicMoney('allocations.*.amount', { optional: false }),
  body('allocations.*.amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'allocations')),
  reasonText('reason', 3, 500),
  body('idempotency_key').trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'idempotency_key')),
];

export const validateAllocationDecision = [uuidParam('requestId'), body('reason').optional({ values: 'null' }).trim().isLength({ max: 500 }).withMessage(msg('validation.max_length', 'reason', { max: 500 }))];

export const validateInsurerReversalRequest = [uuidParam('id'), reasonText('reason', 3, 300), body('idempotency_key').trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'idempotency_key'))];

export const validateListInsurerPayments = [optionalUuidQuery('insurance_company_id'), optionalDateQuery('from'), optionalDateQuery('to'), ...pagination()];
