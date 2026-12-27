import { body } from 'express-validator';
import { enumIn, expectedUpdatedAt, msg, optionalString, uuidArray, uuidBody, uuidParam } from '../../shared/validation';
import { TOOTH_SURFACES } from '../../shared/teeth';
import {
  CONDITION_DETAILS, DENTAL_MATERIALS, LESION_TYPES, MISSING_DETAILS, ORTHO_APPLIANCES, ORTHO_DRIFTS, ORTHO_VERTICALS,
} from '../../shared/dental-rules';
import {
  DENTAL_CHART_TYPES, DENTAL_PROCEDURE_KINDS, MAX_BULK_TEETH, MAX_COVERED_TEETH, TOOTH_CONDITION_SEVERITIES, TOOTH_CONDITION_STATUSES, TOOTH_CONDITION_TYPES,
  TOOTH_STATUSES, TOOTH_UPDATE_FIELDS,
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

/** A JSON boolean — `"true"` or `1` are not. */
const strictBoolean = (field: string) =>
  body(field).optional({ values: 'null' }).custom((v) => typeof v === 'boolean').withMessage(msg('validation.invalid_value', field));

/**
 * 021 (MVP v1.16 §10 rule 14): the shapes of a condition's detail. Which values a type allows, and the per-surface
 * ICDAS / depth inside `surface_details`, are rules (`shared/dental-rules.ts`) the service refuses per field with a 422.
 */
const conditionDetailShape = [
  enumIn('detail', CONDITION_DETAILS),
  enumIn('lesion_type', LESION_TYPES),
  body('surface_details')
    .optional({ values: 'null' })
    .custom((v) => typeof v === 'object' && !Array.isArray(v))
    .withMessage(msg('validation.invalid_value', 'surface_details')),
  strictBoolean('secondary'),
  strictBoolean('under_crown'),
];

export const validatePatientIdParam = [uuidParam('patientId')];

export const validateCreateChart = [uuidBody('encounter_id', true), enumIn('chart_type', DENTAL_CHART_TYPES)];

export const validateUpdateChart = [
  expectedUpdatedAt(),
  uuidParam('id'),
  uuidBody('encounter_id', true),
  optionalString('notes', 5000),
  enumIn('chart_type', DENTAL_CHART_TYPES),
];

export const validateUpdateTooth = [
  uuidParam('id'),
  uuidBody('encounter_id', true),
  expectedUpdatedAt(),
  enumIn('status', TOOTH_STATUSES),
  optionalString('notes', 2000),
  // 021 US6: a socket or closed gap; whether the tooth is missing is a rule the service refuses with a 422.
  enumIn('missing_detail', MISSING_DETAILS),
  // 021 US7 (MVP v1.16 §10 rules 17–18): mobility is a whole number — 0–3 and never on a missing tooth are rules the
  // service refuses with a 422 (shared/dental-rules.ts `toothFailures`); null clears it. The markers by their enums.
  body('mobility').optional({ values: 'null' }).custom((v) => Number.isInteger(v)).withMessage(msg('validation.invalid_value', 'mobility')),
  enumIn('ortho_appliance', ORTHO_APPLIANCES),
  enumIn('ortho_drift', ORTHO_DRIFTS),
  enumIn('ortho_vertical', ORTHO_VERTICALS),
  strictBoolean('ortho_rotated'),
  body().custom((_, { req }) => {
    if (TOOTH_UPDATE_FIELDS.every((field) => req.body[field] === undefined)) throw new Error('at_least_one');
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
  ...conditionDetailShape,
];

/** Spec §10 rule 9 (v1.2): one whole-tooth condition for 1–52 teeth of the chart — no surfaces; 021: a `detail` only. */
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
  enumIn('detail', CONDITION_DETAILS),
];

/** 015 R12: the same status for 1–52 teeth of the chart (Set status in the selection card). */
export const validateBulkToothStatus = [
  uuidParam('id'),
  uuidArray('tooth_ids', 1),
  body('tooth_ids')
    .custom((arr: unknown[]) => !Array.isArray(arr) || arr.length <= MAX_BULK_TEETH)
    .withMessage(msg('validation.invalid_value', 'tooth_ids')),
  enumIn('status', TOOTH_STATUSES, false),
  uuidBody('encounter_id', true),
];

export const validateUpdateCondition = [
  uuidParam('id'),
  surfacesArray('surfaces'),
  enumIn('severity', TOOTH_CONDITION_SEVERITIES),
  optionalString('description', 2000),
  enumIn('status', TOOTH_CONDITION_STATUSES),
  ...conditionDetailShape,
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
  // 021 US6 (MVP v1.16 §10 rule 15): the shapes only — which material a kind takes, the pin's kind and the covered
  // teeth's arch and state are rules the dental hook refuses per field with a 422 (shared/dental-rules.ts).
  body('dental.material_code').optional({ values: 'null' }).isIn([...DENTAL_MATERIALS]).withMessage(msg('validation.invalid_value', 'material_code')),
  body('dental.parapulpal_pin').optional({ values: 'null' }).custom((v) => typeof v === 'boolean').withMessage(msg('validation.invalid_value', 'parapulpal_pin')),
  body('dental.covered_teeth')
    .optional({ values: 'null' })
    .isArray({ max: MAX_COVERED_TEETH })
    .withMessage(msg('validation.invalid_value', 'covered_teeth'))
    .bail()
    .custom((arr: unknown[]) => arr.every((v) => Number.isInteger(v)))
    .withMessage(msg('validation.invalid_value', 'covered_teeth')),
];
