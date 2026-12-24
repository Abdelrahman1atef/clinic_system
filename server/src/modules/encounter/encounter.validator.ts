import { body, query } from 'express-validator';
import { clinicMoney, enumIn, expectedUpdatedAt, msg, optionalBoolean, optionalReasonText, optionalString, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import {
  CERTAINTIES, DIAGNOSIS_SEVERITIES, DIAGNOSIS_TYPES, ENCOUNTER_FOLLOW_UP_FIELDS, ENCOUNTER_STATUSES, FINDING_KINDS, FINDING_LATERALITIES, MAX_FINDING_TEETH,
  PROCEDURE_STATUSES, PROCEDURE_EXECUTION_PROGRESS,
} from './encounter.constants';
import { TOOTH_SURFACES, isValidToothNumber } from '../../shared/teeth';
import { FINDING_RULE_KEYS } from '../../shared/finding-rules';
import { APPOINTMENT_TYPES } from '../appointment/appointment.constants';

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
  // 021 research R8: the type of a walk-in visit's appointment (ignored when the visit starts from an appointment).
  enumIn('appointment_type', APPOINTMENT_TYPES),
  // 056 (MVP v1.56 §9): a doctor's walk-in visit may be a session of an open treatment plan.
  uuidBody('treatment_plan_id', true),
  optionalString('chief_complaint', 2000),
  optionalString('clinical_notes', 4000),
  optionalString('examination_notes', 4000),
];

const followUpFields = [
  optionalBoolean('follow_up_needed'),
  isoDate('follow_up_date', true),
  optionalString('follow_up_notes', 2000),
  body('follow_up_date').custom((value, { req }) => {
    if (req.body.follow_up_needed !== true || !value) return true;
    return new Date(value).getTime() > Date.now();
  }).withMessage(msg('validation.future_date', 'follow_up_date')),
];

/** Audit T2-4 (D21): `POST /encounters/:id/reopen` names why - 3 to 300 characters. */
export const validateReopen = [uuidParam('id'), reasonText('reason', 3, 300)];

/** #538: the completion takes the reason for an empty close, the way the reopen takes the reason for a reopen (3-300, optional). */
export const validateComplete = [uuidParam('id'), optionalReasonText('reason', 3, 300)];

export const validateUpdateEncounter = [
  uuidParam('id'),
  expectedUpdatedAt(),
  optionalString('chief_complaint', 2000),
  optionalString('clinical_notes', 4000),
  optionalString('examination_notes', 4000),
  uuidBody('provider_id', true),
  ...followUpFields,
];

/** 021 research R11 (MVP v1.16 §9 rule 20): the follow-up fields only, at least one of them. */
export const validateUpdateFollowUp = [
  uuidParam('id'),
  expectedUpdatedAt(),
  ...followUpFields,
  body()
    .custom((_value, { req }) => ENCOUNTER_FOLLOW_UP_FIELDS.some((field) => req.body?.[field] !== undefined))
    .withMessage(msg('validation.required', 'follow_up_needed')),
];

/** 021 research R12 (MVP v1.16 §9 rule 22): `{ rule_key, tooth_number }` — a rule of the published table and a stored tooth. */
export const validateDismissSuggestion = [
  uuidParam('id'),
  body('rule_key')
    .exists({ values: 'null' })
    .withMessage(msg('validation.required', 'rule_key'))
    .bail()
    .isIn([...FINDING_RULE_KEYS])
    .withMessage(msg('validation.invalid_value', 'rule_key')),
  body('tooth_number')
    .exists({ values: 'null' })
    .withMessage(msg('validation.required', 'tooth_number'))
    .bail()
    .isInt()
    .withMessage(msg('validation.invalid_value', 'tooth_number'))
    .bail()
    .toInt()
    .custom((n: number) => isValidToothNumber(n))
    .withMessage(msg('validation.invalid_value', 'tooth_number')),
];

/** 021 research R35 (MVP v1.16 §9 rule 24): `{ closed: boolean }` — set or clear *Treatment finished*. */
/** 056: `PUT /encounters/:id/treatment-plan` - a plan id or null (unlink). */
export const validateClassifyVisit = [
  uuidParam('id'),
  body('as').isIn(['treatment_session', 'consultation']).withMessage(msg('validation.invalid_value', 'as')),
  body('treatment_plan_id').if(body('as').equals('treatment_session')).isUUID().withMessage(msg('validation.required', 'treatment_plan_id')),
];

export const validateSetTreatmentPlan = [uuidParam('id'), uuidBody('treatment_plan_id', true), expectedUpdatedAt()];

export const validateSetCase = [
  uuidParam('id'),
  expectedUpdatedAt(),
  body('closed')
    .exists({ values: 'null' })
    .withMessage(msg('validation.required', 'closed'))
    .bail()
    .isBoolean({ strict: true })
    .withMessage(msg('validation.invalid_value', 'closed')),
];

const requiredUuidQuery = (field: string) =>
  query(field).notEmpty().withMessage(msg('validation.required', field)).bail().isUUID().withMessage(msg('validation.invalid_uuid', field));

/** 021 research R35 (MVP v1.16 §8 rule 20) — GET /appointments/visit-category. */
export const validateVisitCategory = [
  requiredUuidQuery('patient_id'),
  requiredUuidQuery('provider_id'),
  query('date').optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'date')),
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
  // v1.63.15 (MVP §9 rule 32): add the short summary to each row
  query('summary').optional().isBoolean().withMessage(msg('validation.invalid_value', 'summary')).toBoolean(),
  ...pagination(),
];

const toothNumbers = body('tooth_numbers')
  .optional({ values: 'null' })
  .isArray({ max: MAX_FINDING_TEETH })
  .withMessage(msg('validation.invalid_value', 'tooth_numbers'))
  .bail()
  .custom((arr: unknown[]) => arr.every((v) => Number.isInteger(v) && isValidToothNumber(Number(v))))
  .withMessage(msg('validation.invalid_value', 'tooth_numbers'))
  .customSanitizer((arr: number[]) => [...new Set(arr)]);

/** Kind-only fields (spec §9 rule 11): on create the kind is in the body, defaulting to a diagnosis. */
const diagnosisOnlyOnCreate = (field: 'certainty' | 'type', key: string) =>
  body(field)
    .optional({ values: 'null' })
    .custom((_value, { req }) => (req.body?.kind ?? 'diagnosis') === 'diagnosis')
    .withMessage(msg(key, field));

const findingFields = [
  optionalString('name_ar', 255),
  optionalString('code', 32),
  enumIn('severity', DIAGNOSIS_SEVERITIES),
  toothNumbers,
  // 021 US7 (MVP v1.16 §9): the side of a finding without teeth — with teeth it is a rule the service refuses (422).
  enumIn('laterality', FINDING_LATERALITIES),
  optionalString('description', 2000),
  optionalString('notes', 2000),
];

export const validateDiagnosis = [
  enumIn('kind', FINDING_KINDS),
  uuidBody('catalog_item_id', true),
  // A catalogue finding takes its names from the catalogue; a free-text one must be named.
  body('name')
    .if((_value: unknown, { req }: { req: { body?: { catalog_item_id?: unknown } } }) => !req.body?.catalog_item_id)
    .trim()
    .notEmpty()
    .withMessage(msg('validation.required', 'name'))
    .bail()
    .isLength({ max: 255 })
    .withMessage(msg('validation.max_length', 'name', { max: 255 })),
  enumIn('type', DIAGNOSIS_TYPES),
  enumIn('certainty', CERTAINTIES),
  diagnosisOnlyOnCreate('certainty', 'errors.certainty_diagnosis_only'),
  diagnosisOnlyOnCreate('type', 'errors.type_diagnosis_only'),
  ...findingFields,
];

export const validateDiagnosisUpdate = [
  uuidParam('id'),
  expectedUpdatedAt(),
  optionalString('name', 255),
  enumIn('type', DIAGNOSIS_TYPES),
  enumIn('certainty', CERTAINTIES),
  ...findingFields,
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
  // 045 (§12 rule 36): in the clinic currency's digits — more is refused, never rounded away.
  clinicMoney('unit_price'),
  clinicMoney('discount'),
  uuidBody('treatment_plan_id', true),
  uuidBody('planned_procedure_id', true),
  // 051 (MVP v1.49 §9 rule 26): the diagnosis the service treats; null clears it (refused by the service when required).
  uuidBody('diagnosis_id', true),
  // 058: the additional-cost request this work belongs to (pending; one procedure per request).
  uuidBody('additional_cost_request_id', true),
  optionalString('notes', 2000),
];

export const validateProcedureUpdate = [
  uuidParam('id'),
  expectedUpdatedAt(),
  ...validateProcedure,
  enumIn('status', PROCEDURE_STATUSES),
  body('execution_progress').optional().custom((value: unknown) => PROCEDURE_EXECUTION_PROGRESS.some((progress) => progress === value))
    .withMessage(msg('validation.invalid_value', 'execution_progress', { values: PROCEDURE_EXECUTION_PROGRESS.join(', ') })),
  uuidBody('provider_id', true),
];

export const validateProcedureId = [uuidParam('id')];
export const validateRemoveProcedure = [...validateProcedureId, expectedUpdatedAt()];
