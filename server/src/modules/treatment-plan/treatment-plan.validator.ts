import { body, query } from 'express-validator';
import {
  clinicMoney, enumIn, expectedUpdatedAt, msg, optionalString, pagination, requiredString, uuidBody, uuidParam,
} from '../../shared/validation';
import { TOOTH_SURFACES, isValidToothNumber } from '../../shared/teeth';
import { BILLING_SCHEDULES, PRICING_MODES } from './treatment-plan.agreement';
import { ACKNOWLEDGMENT_METHODS, DENTAL_KINDS, ITEM_STATUSES, PLAN_STATUSES } from './treatment-plan.constants';

const isoDate = (field: string, optional: boolean) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain.notEmpty().withMessage(msg('validation.required', field)).bail())
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', field));
};

/** 045 (§12 rule 36): a plan price in the clinic currency's digits — more is refused, never rounded away. */
const optionalMoney = (field: string) => clinicMoney(field);

const toothNumberBody = (field = 'tooth_number') =>
  body(field)
    .optional({ values: 'null' })
    .isInt()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .toInt()
    .custom((value: number) => isValidToothNumber(value))
    .withMessage(msg('validation.invalid_value', field));

const toothSurfacesBody = (field = 'tooth_surfaces') =>
  body(field)
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .custom((arr: unknown[]) => arr.every((s) => (TOOTH_SURFACES as readonly string[]).includes(s as string)))
    .withMessage(msg('validation.invalid_value', field));

export const validatePlanId = [uuidParam('id')];

/** 056 (MVP v1.56 §11): the estimate of a plan's sessions - 1-50 or null - and the reason for raising it. */
export const validateSessionCount = [
  uuidParam('id'),
  body('expected_session_count')
    .exists({ values: 'undefined' })
    .withMessage(msg('validation.required', 'expected_session_count'))
    .bail()
    .custom((value: unknown) => value === null || (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 50))
    .withMessage(msg('validation.out_of_range', 'expected_session_count', { min: 1, max: 50 })),
  body('reason').optional({ values: 'null' }).isString().trim().isLength({ min: 3, max: 300 }).withMessage(msg('validation.max_length', 'reason', { max: 300 })),
];
export const validatePatientIdParam = [uuidParam('patientId')];

export const validateCreatePlan = [
  uuidBody('patient_id'),
  requiredString('title', 255),
  optionalString('description', 5000),
  optionalString('notes', 5000),
  uuidBody('encounter_id', true),
  uuidBody('provider_id', true),
  optionalMoney('total_discount'),
];

export const validateUpdatePlan = [
  uuidParam('id'),
  expectedUpdatedAt(),
  optionalString('title', 255),
  optionalString('description', 5000),
  optionalString('notes', 5000),
  uuidBody('provider_id', true),
  optionalMoney('total_discount'),
];

export const validateAcceptPlan = [
  uuidParam('id'),
  enumIn('acknowledgment_method', ACKNOWLEDGMENT_METHODS, false),
  optionalString('acknowledgment_note', 500),
  uuidBody('acknowledgment_document_id', true),
  // 057 (MVP v1.57 §11): the pricing agreement chosen with the acceptance - the service validates the amounts at the clinic's digits.
  enumIn('pricing_mode', PRICING_MODES, true),
  body('agreed_total').optional({ values: 'null' }).custom((v: unknown) => typeof v === 'string' || typeof v === 'number').withMessage(msg('validation.invalid_value', 'agreed_total')),
  enumIn('billing_schedule', BILLING_SCHEDULES, true),
  body('phase_amounts').optional({ values: 'null' }).isArray({ max: 100 }).withMessage(msg('validation.invalid_value', 'phase_amounts')),
];

export const validateCancelPlan = [
  uuidParam('id'),
  body('reason').trim().isLength({ min: 3, max: 500 }).withMessage(msg('validation.max_length', 'reason', { max: 500 })),
];

export const validateCreatePhase = [
  uuidParam('id'),
  requiredString('name', 255),
  optionalString('description', 5000),
  body('sort_order').optional({ values: 'null' }).isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt(),
];

export const validateUpdatePhase = [
  uuidParam('id'),
  optionalString('name', 255),
  optionalString('description', 5000),
  body('sort_order').optional({ values: 'null' }).isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt(),
];

export const validateCreateItem = [
  uuidParam('id'),
  uuidBody('service_id', true),
  optionalString('name', 255),
  optionalMoney('estimated_price'),
  optionalMoney('discount'),
  toothNumberBody(),
  toothSurfacesBody(),
  enumIn('dental_kind', DENTAL_KINDS),
  uuidBody('provider_id', true),
  isoDate('scheduled_date', true),
  optionalString('notes', 5000),
  body('sort_order').optional({ values: 'null' }).isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt(),
];

export const validateUpdateItem = [
  uuidParam('id'),
  uuidBody('service_id', true),
  optionalString('name', 255),
  optionalMoney('estimated_price'),
  optionalMoney('discount'),
  toothNumberBody(),
  toothSurfacesBody(),
  enumIn('dental_kind', DENTAL_KINDS),
  uuidBody('provider_id', true),
  isoDate('scheduled_date', true),
  optionalString('notes', 5000),
  body('sort_order').optional({ values: 'null' }).isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'sort_order')).toInt(),
  body('status').optional({ values: 'null' }).equals('cancelled').withMessage(msg('validation.invalid_value', 'status')),
];

export const validateBulkItems = [
  uuidParam('id'),
  uuidBody('service_id'),
  body('tooth_numbers')
    .isArray({ min: 1 })
    .withMessage(msg('validation.required', 'tooth_numbers'))
    .bail()
    .custom((arr: unknown[]) => {
      const nums = arr.map(Number);
      return nums.every((n) => isValidToothNumber(n)) && new Set(nums).size === nums.length;
    })
    .withMessage(msg('validation.invalid_value', 'tooth_numbers')),
  optionalMoney('discount'),
  optionalString('notes', 5000),
  uuidBody('provider_id', true),
];

export const validateCompleteItem = [
  uuidParam('id'),
  isoDate('completed_date', true),
  uuidBody('procedure_id', true),
];

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateListPlans = [
  query('status')
    .optional({ values: 'null' })
    .custom((value: string) => value.split(',').every((s) => (PLAN_STATUSES as readonly string[]).includes(s.trim())))
    .withMessage(msg('validation.invalid_value', 'status')),
  optionalUuidQuery('patient_id'),
  optionalUuidQuery('provider_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];

export const validatePatientPlans = [
  uuidParam('patientId'),
  // Query, not body (T043 fix) — `optionalBoolean` validates `body()`, which a GET request never carries.
  query('linkable').optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', 'linkable')).toBoolean(),
];

// Re-exported for other modules that need the item-status set (e.g. contract tests).
export const ITEM_STATUS_VALUES = ITEM_STATUSES;
