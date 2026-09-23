import { body, query } from 'express-validator';
import { enumIn, msg, optionalBoolean, optionalString, pagination, requiredString, uuidBody, uuidParam } from '../../shared/validation';
import {
  DIAGNOSIS_SEVERITIES, DIAGNOSIS_TYPES, ENCOUNTER_STATUSES, PROCEDURE_STATUSES,
} from './encounter.constants';
import { TOOTH_SURFACES, isValidToothNumber } from '../../shared/teeth';

const isoDate = (field: string, optional: boolean) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain.notEmpty().withMessage(msg('validation.required', field)).bail())
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', field));
};

export const validateEncounterId = [uuidParam('id')];

export const validateCreateEncounter = [
  uuidBody('appointment_id', true),
  uuidBody('patient_id', true),
  optionalString('chief_complaint', 2000),
  optionalString('clinical_notes', 4000),
  optionalString('examination_notes', 4000),
];

export const validateUpdateEncounter = [
  uuidParam('id'),
  optionalString('chief_complaint', 2000),
  optionalString('clinical_notes', 4000),
  optionalString('examination_notes', 4000),
  optionalBoolean('follow_up_needed'),
  isoDate('follow_up_date', true),
  optionalString('follow_up_notes', 2000),
  uuidBody('provider_id', true),
  body('follow_up_date').custom((value, { req }) => {
    if (req.body.follow_up_needed !== true || !value) return true;
    return new Date(value).getTime() > Date.now();
  }).withMessage(msg('validation.future_date', 'follow_up_date')),
];

export const validateCancelEncounter = [uuidParam('id'), body('reason').trim().isLength({ min: 3, max: 500 }).withMessage(msg('validation.max_length', 'reason', { max: 500 }))];

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateListEncounters = [
  optionalUuidQuery('patient_id'),
  optionalUuidQuery('provider_id'),
  query('status').optional({ values: 'null' }).isIn(ENCOUNTER_STATUSES as string[]).withMessage(msg('validation.invalid_value', 'status')),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];

export const validateDiagnosis = [
  requiredString('name', 255),
  optionalString('code', 32),
  enumIn('type', DIAGNOSIS_TYPES),
  enumIn('severity', DIAGNOSIS_SEVERITIES),
  optionalString('description', 2000),
  optionalString('notes', 2000),
];

export const validateDiagnosisUpdate = [
  uuidParam('id'),
  optionalString('name', 255),
  optionalString('code', 32),
  enumIn('type', DIAGNOSIS_TYPES),
  enumIn('severity', DIAGNOSIS_SEVERITIES),
  optionalString('description', 2000),
  optionalString('notes', 2000),
];

export const validateDiagnosisId = [uuidParam('id')];

const toothNumber = body('tooth_number')
  .optional({ values: 'null' })
  .isInt()
  .withMessage(msg('validation.invalid_value', 'tooth_number'))
  .bail()
  .custom((v: number) => isValidToothNumber(Number(v)))
  .withMessage(msg('validation.invalid_value', 'tooth_number'))
  .toInt();

const toothSurface = body('tooth_surface')
  .optional({ values: 'null' })
  .isArray()
  .withMessage(msg('validation.invalid_value', 'tooth_surface'))
  .bail()
  .custom((arr: unknown[]) => arr.every((v) => TOOTH_SURFACES.includes(v as never)))
  .withMessage(msg('validation.invalid_value', 'tooth_surface'));

export const validateProcedure = [
  uuidBody('service_id', true),
  optionalString('name', 255),
  optionalString('description', 2000),
  toothNumber,
  toothSurface,
  body('quantity').optional({ values: 'null' }).isInt({ min: 1 }).withMessage(msg('validation.invalid_value', 'quantity')).toInt(),
  body('unit_price').optional({ values: 'null' }).isFloat({ min: 0 }).withMessage(msg('validation.invalid_value', 'unit_price')).toFloat(),
  body('discount').optional({ values: 'null' }).isFloat({ min: 0 }).withMessage(msg('validation.invalid_value', 'discount')).toFloat(),
  uuidBody('treatment_plan_id', true),
  uuidBody('planned_procedure_id', true),
  optionalString('notes', 2000),
];

export const validateProcedureUpdate = [
  uuidParam('id'),
  ...validateProcedure,
  enumIn('status', PROCEDURE_STATUSES),
  uuidBody('provider_id', true),
];

export const validateProcedureId = [uuidParam('id')];
