import { body } from 'express-validator';
import { enumIn, msg, optionalString, uuidArray, uuidBody, uuidParam } from '../../shared/validation';
import { TOOTH_SURFACES } from '../../shared/teeth';
import {
  DENTAL_CHART_TYPES, DENTAL_PROCEDURE_KINDS, MAX_BULK_TEETH, TOOTH_CONDITION_SEVERITIES, TOOTH_CONDITION_STATUSES, TOOTH_CONDITION_TYPES,
  TOOTH_STATUSES,
} from './dental.constants';

export { uuidParam };

const surfacesArray = (field: string): ReturnType<typeof body> =>
  body(field)
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .custom((arr: unknown[]) => arr.every((v) => (TOOTH_SURFACES as readonly string[]).includes(v as string)))
    .withMessage(msg('validation.invalid_value', field));

export const validatePatientIdParam = [uuidParam('patientId')];

export const validateCreateChart = [enumIn('chart_type', DENTAL_CHART_TYPES)];

export const validateUpdateChart = [
  uuidParam('id'),
  optionalString('notes', 5000),
  enumIn('chart_type', DENTAL_CHART_TYPES),
];

export const validateUpdateTooth = [
  uuidParam('id'),
  enumIn('status', TOOTH_STATUSES),
  optionalString('notes', 2000),
  body().custom((_, { req }) => {
    if (req.body.status === undefined && req.body.notes === undefined) {
      throw new Error('at_least_one');
    }
    return true;
  }).withMessage(msg('validation.required', 'status')),
];

export const validateCreateCondition = [
  uuidParam('id'),
  enumIn('condition', TOOTH_CONDITION_TYPES, false),
  enumIn('severity', TOOTH_CONDITION_SEVERITIES, false),
  surfacesArray('surfaces'),
  optionalString('description', 2000),
  uuidBody('encounter_id', true),
];

/** Spec §10 rule 9 (v1.2): one whole-tooth condition for 1–52 teeth of the chart — no surfaces. */
export const validateBulkConditions = [
  uuidParam('id'),
  uuidArray('tooth_ids', 1),
  body('tooth_ids')
    .custom((arr: unknown[]) => !Array.isArray(arr) || arr.length <= MAX_BULK_TEETH)
    .withMessage(msg('validation.invalid_value', 'tooth_ids')),
  enumIn('condition', TOOTH_CONDITION_TYPES, false),
  enumIn('severity', TOOTH_CONDITION_SEVERITIES, false),
  optionalString('description', 2000),
  uuidBody('encounter_id', true),
];

/** 015 R12: the same status for 1–52 teeth of the chart (Set status in the selection card). */
export const validateBulkToothStatus = [
  uuidParam('id'),
  uuidArray('tooth_ids', 1),
  body('tooth_ids')
    .custom((arr: unknown[]) => !Array.isArray(arr) || arr.length <= MAX_BULK_TEETH)
    .withMessage(msg('validation.invalid_value', 'tooth_ids')),
  enumIn('status', TOOTH_STATUSES, false),
];

export const validateUpdateCondition = [
  uuidParam('id'),
  surfacesArray('surfaces'),
  enumIn('severity', TOOTH_CONDITION_SEVERITIES),
  optionalString('description', 2000),
  enumIn('status', TOOTH_CONDITION_STATUSES),
];

/** Spec §10 rule 6/7 — the `dental` sub-object accepted on procedure create/update (research R7). */
export const validateProcedureDental = [
  body('dental').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'dental')),
  body('dental.material').optional({ values: 'null' }).isString().isLength({ max: 100 }).withMessage(msg('validation.max_length', 'material', { max: 100 })),
  body('dental.shade').optional({ values: 'null' }).isString().isLength({ max: 20 }).withMessage(msg('validation.max_length', 'shade', { max: 20 })),
  body('dental.notes').optional({ values: 'null' }).isString().isLength({ max: 2000 }).withMessage(msg('validation.max_length', 'notes', { max: 2000 })),
  body('dental.kind').optional({ values: 'null' }).isIn([...DENTAL_PROCEDURE_KINDS]).withMessage(msg('validation.invalid_value', 'kind')),
  body('dental.resolves_condition_ids')
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', 'resolves_condition_ids'))
    .bail()
    .custom((arr: unknown[]) => arr.every((v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)))
    .withMessage(msg('validation.invalid_uuid', 'resolves_condition_ids')),
];
