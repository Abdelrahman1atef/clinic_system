import { body, header, query } from 'express-validator';
import { enumIn, clinicMoney, msg, pagination, reasonText, uuidParam } from '../../shared/validation';
import { PAYMENT_METHODS, REFUND_KINDS } from './payment.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));
const optionalEnumQuery = (field: string, values: readonly string[]) => query(field).optional({ values: 'null' }).isIn(values as string[]).withMessage(msg('validation.invalid_value', field));

/** `POST /invoices/:id/payments`: an amount above zero and one of the patient-payment methods. */
export const validateCreatePayment = [
  uuidParam('id'),
  // Audit FIN-13 (D6): an optional Idempotency-Key of 8-128 safe characters (a UUID is what the client sends).
  header('Idempotency-Key').optional().trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  enumIn('payment_method', PAYMENT_METHODS, false),
  body('payment_date').optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'payment_date')),
  body('date_reason').optional({ values: 'null' }).trim().isLength({ min: 3, max: 300 }).withMessage(msg('validation.max_length', 'date_reason', { max: 300 })),
  body('reference_number').optional({ values: 'null' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'reference_number', { max: 100 })),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
];

export const validatePatientAdvance = [
  uuidParam('patientId'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  enumIn('payment_method', PAYMENT_METHODS, false),
  body('received_on').optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'received_on')),
  body('reference_number').optional({ values: 'null' }).trim().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'reference_number', { max: 100 })),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
];

export const validateAdvanceApplication = [
  uuidParam('id'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  body('invoice_id').isUUID().withMessage(msg('validation.invalid_uuid', 'invoice_id')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
];

export const validateAdvanceRefund = [
  uuidParam('id'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  enumIn('payment_method', PAYMENT_METHODS, false),
  reasonText('reason'),
];

export const validateAdvanceReversal = [
  uuidParam('id'),
  header('Idempotency-Key').trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  reasonText('reason'),
];

export const validateListPayments = [
  optionalEnumQuery('method', [...PAYMENT_METHODS, 'insurance']),
  optionalEnumQuery('kind', ['payment', 'refund']),
  optionalUuidQuery('received_by'),
  optionalUuidQuery('patient_id'),
  optionalUuidQuery('invoice_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];

/** `POST /payments/:id/refund`: an amount above zero and a reason. */
export const validateRefundPayment = [
  uuidParam('id'),
  body('idempotency_key').optional().trim().matches(/^[A-Za-z0-9_:.-]{8,128}$/).withMessage(msg('validation.invalid_value', 'idempotency_key')),
  clinicMoney('amount', { optional: false }),
  body('amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'amount')),
  reasonText('reason'),
  enumIn('refund_kind', REFUND_KINDS),
];

/** Request queue decisions reference only the immutable request id and an optional audit reason. */
export const validateRefundRequestId = [
  uuidParam('id'),
  body('reason').optional({ values: 'null' }).trim().isLength({ min: 3, max: 500 }).withMessage(msg('validation.max_length', 'reason', { max: 500 })),
];

/** `GET /payments/:id/ticket`: the payment id only. */
export const validateTicket = [uuidParam('id')];
