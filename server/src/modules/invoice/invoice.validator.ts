import { body, query, type ValidationChain } from 'express-validator';
import { enumIn, clinicMoney, msg, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { BILL_AS, DISCOUNT_TYPES, INVOICE_STATUSES, LINE_KINDS, PLAN_SCOPES } from './invoice.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));
const optionalDateBody = (field: string) => body(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateInvoiceId = [uuidParam('id')];
export const validatePatientBilling = [uuidParam('id')];
export const validateEncounterInvoice = [uuidParam('encounterId')];
/** 037 (MVP v1.33 §12 rule 28): the appointment's check-in invoice. */
export const validateAppointmentInvoice = [uuidParam('appointmentId')];

/** `POST /encounters/:id/no-charge` (MVP v1.17 §12 rule 27): the waiver's note is required, 3-500 characters. */
export const validateWaiveVisit = [uuidParam('encounterId'), reasonText('note')];

/** 052 (MVP v1.50 §12 rule 16): the route of a bill — present (not null) and one of `coverage`, `cash`. */
const billAsBody = (optional: boolean) => {
  const chain = body('bill_as');
  return (optional ? chain.optional() : chain.exists({ values: 'null' }).withMessage(msg('validation.required', 'bill_as')).bail())
    .isIn(BILL_AS as unknown as string[])
    .withMessage(msg('validation.invalid_value', 'bill_as', { values: BILL_AS.join(', ') }));
};

/** `POST /encounters/:encounterId/bill` (052, MVP v1.50 §12 rule 38): *Send insurance bill* / *Send cash bill* — the route is required. */
export const validateSendBill = [uuidParam('encounterId'), billAsBody(false)];

/** 063: `POST /invoices/:id/credit-and-reissue` - the reason is the credit note's. */
export const validateCreditAndReissue = [uuidParam('id'), reasonText('reason')];

export const validateListInvoices = [
  query('status').optional({ values: 'null' }).isIn(INVOICE_STATUSES as unknown as string[]).withMessage(msg('validation.invalid_value', 'status')),
  query('overdue').optional().isBoolean().withMessage(msg('validation.invalid_value', 'overdue')).toBoolean(true),
  query('einvoice_status').optional().isIn(['none', 'pending', 'reported', 'cleared', 'rejected']).withMessage(msg('validation.invalid_value', 'einvoice_status')),
  optionalUuidQuery('patient_id'),
  optionalUuidQuery('provider_id'),
  optionalUuidQuery('insurance_company_id'),
  optionalUuidQuery('encounter_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];

/** The rules of one line; `at` is the body path of the line ("" for the body itself, "items.*." inside a list). */
const itemRules = (at: string): ValidationChain[] => [
  body(`${at}description`).optional({ values: 'null' }).trim().isLength({ min: 1, max: 255 }).withMessage(msg('validation.max_length', 'description', { max: 255 })),
  body(`${at}quantity`).optional({ values: 'null' }).isInt({ min: 1, max: 100000 }).withMessage(msg('validation.invalid_value', 'quantity')).toInt(),
  clinicMoney(`${at}unit_price`),
  clinicMoney(`${at}discount`),
  enumIn(`${at}line_kind`, LINE_KINDS),
  body(`${at}service_id`).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'service_id')),
  body(`${at}tooth_number`).optional({ values: 'null' }).isInt({ min: 1, max: 85 }).withMessage(msg('validation.invalid_value', 'tooth_number')).toInt(),
  body(`${at}vat_exempt`).optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', 'vat_exempt')).toBoolean(true),
];

/** `POST /invoices`: a patient and, optionally, the first lines. A line needs a description or a price-list service. */
export const validateCreateInvoice = [
  uuidBody('patient_id'),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
  body('items').optional({ values: 'null' }).isArray({ max: 200 }).withMessage(msg('validation.invalid_value', 'items')),
  ...itemRules('items.*.'),
];

export const validateAddItem = [
  uuidParam('id'),
  body('description').custom((value, { req }) => !!(String(value ?? '').trim() || req.body?.service_id)).withMessage(msg('validation.required', 'description')),
  ...itemRules(''),
];

export const validateUpdateItem = [uuidParam('id'), ...itemRules('')];

export const validateUpdateInvoice = [
  uuidParam('id'),
  optionalDateBody('due_date'),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
  clinicMoney('discount_amount'),
  enumIn('discount_type', DISCOUNT_TYPES),
  // 052 (MVP v1.50 §12 rule 16): the desk switches a draft between the patient's coverage and cash.
  billAsBody(true),
];

export const validateCancelInvoice = [
  uuidParam('id'),
  reasonText('reason'),
];

/** `POST /treatment-plans/:id/invoices`: the scope, with its phase or its items. */
export const validatePlanInvoice = [
  uuidParam('id'),
  enumIn('scope', PLAN_SCOPES, false),
  body('phase_id').if(body('scope').equals('phase')).isUUID().withMessage(msg('validation.required', 'phase_id')),
  body('planned_procedure_ids').if(body('scope').equals('items')).isArray({ min: 1, max: 500 }).withMessage(msg('validation.required', 'planned_procedure_ids')),
  body('planned_procedure_ids.*').if(body('scope').equals('items')).isUUID().withMessage(msg('validation.invalid_uuid', 'planned_procedure_ids')),
];

export const validatePlanInvoices = [uuidParam('id')];

/** `POST /invoices/:id/credit-notes`: a reason, and a procedure or an amount for a share. */
export const validateCreateCreditNote = [
  uuidParam('id'),
  reasonText('reason'),
  body('procedure_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'procedure_id')),
  clinicMoney('patient_amount'),
  clinicMoney('insurer_amount'),
];
