import { body, query, type ValidationChain } from 'express-validator';
import { enumIn, clinicMoney, expectedUpdatedAt, msg, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { BILL_AS, DISCOUNT_TYPES, INVOICE_STATUSES, LINE_KINDS, PLAN_SCOPES } from './invoice.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));
const optionalDateBody = (field: string) => body(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateInvoiceId = [uuidParam('id')];
export const validatePatientBilling = [uuidParam('id')];
export const validatePatientOutstanding = [
  ...validatePatientBilling,
  query('settlement_target').optional().isBoolean().withMessage(msg('validation.invalid_value', 'settlement_target')).toBoolean(true),
];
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
  expectedUpdatedAt(),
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

// ---- v1.63.8 (spec §12 rule 44): the return request ---------------------------------------------------------------------------

/** `POST /procedures/:procedureId/return-requests`: a reason (3-500), the kind, and for a part the stated amounts of a share. */
export const validateRequestReturn = [
  uuidParam('procedureId'),
  reasonText('reason'),
  body('kind').exists({ values: 'null' }).withMessage(msg('validation.required', 'kind')).bail().isIn(['whole', 'part']).withMessage(msg('validation.invalid_value', 'kind', { values: 'whole, part' })),
  clinicMoney('patient_amount'),
  clinicMoney('insurer_amount'),
];

/** Filters shared by the approver's queue and the requester's own list. */
export const validateListReturns = [
  query('status').optional({ values: 'null' }).isIn(['requested', 'approved', 'declined', 'withdrawn', 'expired', 'invalidated']).withMessage(msg('validation.invalid_value', 'status')),
  optionalUuidQuery('procedure_id'),
  query('skip').optional().isInt({ min: 0 }).withMessage(msg('validation.invalid_value', 'skip')).toInt(),
  query('take').optional().isInt({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'take')).toInt(),
];

export const validateReturnQueue = [
  ...validateListReturns,
  query('with_total').optional().isBoolean().withMessage(msg('validation.invalid_value', 'with_total')).toBoolean(),
];

/** `POST /return-requests/:id/approve`: optional stated amounts (a part of a whole-line request, or less of a part request) and a note. */
export const validateApproveReturn = [
  uuidParam('id'),
  body('disposition').optional().isObject().withMessage(msg('validation.invalid_value', 'disposition')),
  clinicMoney('patient_amount'),
  clinicMoney('insurer_amount'),
  body('note').optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', 'note')).bail().trim().isLength({ max: 500 }).withMessage(msg('validation.max_length', 'note', { max: 500 })),
];

/** `POST /return-requests/:id/decline`: a reason. */
export const validateDeclineReturn = [uuidParam('id'), reasonText('reason')];

/** `POST /return-requests/:id/withdraw`. */
export const validateWithdrawReturn = [uuidParam('id')];

/** `GET /patients/:id/statement` (v1.63.11, MVP §12 rule 45): an optional period on the invoice date. */
export const validateStatement = [
  uuidParam('id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  query('to').custom((to, { req }) => !to || !req.query?.from || String(to) >= String(req.query.from)).withMessage(msg('validation.invalid_value', 'to')),
];
