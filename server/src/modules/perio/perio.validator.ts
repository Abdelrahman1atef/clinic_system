import { body, param, query } from 'express-validator';
import { msg, optionalString, uuidBody, uuidParam } from '../../shared/validation';
import { SITE_CODES } from '../../shared/perio';
import {
  COPY_LAYERS, DEPTH_RANGE, DIABETES_STATUSES, EXAM_TYPES, GRADE_RANGE, IMPLANT_STATUSES, INDEX03_RANGE, KTW_RANGE,
  MARGIN_RANGE, MAX_EXAM_NOTES, MAX_EXAM_TYPE_LABEL, MAX_TOOTH_NOTES, MILLER_RANGE, PERIO_DIAGNOSES, PERIO_EXTENTS,
  PERIO_GRADES, PERIO_STAGES, PHENOTYPES, RECALL_INTERVALS, SMOKING_STATUSES,
} from './perio.constants';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const examDate = () =>
  body('exam_date')
    .optional()
    .custom((value) => typeof value === 'string' && DATE_ONLY.test(value) && !Number.isNaN(Date.parse(value)))
    .withMessage(msg('validation.invalid_date', 'exam_date'));

/** A nullable whole number in `[min, max]`; `null` is allowed (it clears the value). */
const nullableInt = (field: string, range: { min: number; max: number }) =>
  body(field)
    .optional({ values: 'null' })
    .isInt(range)
    .withMessage(msg('validation.invalid_value', field))
    .toInt();

const nullableBoolean = (field: string) =>
  body(field).optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', field)).toBoolean();

export const validatePatientExams = [uuidParam('patientId')];

/** v1.16 rule P14: the type itself only; whether a label is required/allowed is a service rule (422). */
const examTypeRules = () => [
  body('exam_type').optional().isIn(EXAM_TYPES).withMessage(msg('validation.invalid_value', 'exam_type')),
  body('exam_type_label')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: MAX_EXAM_TYPE_LABEL })
    .withMessage(msg('validation.max_length', 'exam_type_label', { max: MAX_EXAM_TYPE_LABEL })),
];

export const validateStartExam = [
  uuidParam('patientId'),
  examDate(),
  uuidBody('examiner_id', true),
  uuidBody('encounter_id', true),
  optionalString('notes', MAX_EXAM_NOTES),
  ...examTypeRules(),
];

export const validateExamId = [uuidParam('id')];

export const validateUpdateExam = [
  uuidParam('id'),
  examDate(),
  uuidBody('examiner_id', true),
  uuidBody('encounter_id', true),
  optionalString('notes', MAX_EXAM_NOTES),
  ...examTypeRules(),
];

const siteRules = SITE_CODES.flatMap((code) => [
  body(`sites.${code}`).optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', `sites.${code}`)),
  nullableInt(`sites.${code}.probing_depth`, DEPTH_RANGE),
  nullableInt(`sites.${code}.gingival_margin`, MARGIN_RANGE),
  nullableBoolean(`sites.${code}.bleeding`),
  nullableBoolean(`sites.${code}.suppuration`),
  // v1.16 P10: O'Leary plaque + Silness-Loe PI / Loe-Silness GI / Mombelli mPI / mBI (implant-only, checked by the service).
  nullableBoolean(`sites.${code}.plaque`),
  nullableInt(`sites.${code}.plaque_index`, INDEX03_RANGE),
  nullableInt(`sites.${code}.gingival_index`, INDEX03_RANGE),
  nullableInt(`sites.${code}.mpi`, INDEX03_RANGE),
  nullableInt(`sites.${code}.mbi`, INDEX03_RANGE),
]);

export const validateSaveTooth = [
  uuidParam('id'),
  // Range 1-32 is checked by the service (404 errors.perio_tooth_not_found), not here.
  param('toothNumber').isInt().withMessage(msg('validation.invalid_value', 'toothNumber')).toInt(),
  body('skipped').optional().isBoolean().withMessage(msg('validation.invalid_value', 'skipped')).toBoolean(),
  nullableInt('mobility', GRADE_RANGE),
  body('furcation').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'furcation')),
  ...(['b', 'l', 'm', 'd'] as const).map((entrance) => nullableInt(`furcation.${entrance}`, GRADE_RANGE)),
  body('notes').optional({ values: 'null' }).trim().isLength({ max: MAX_TOOTH_NOTES }).withMessage(msg('validation.max_length', 'notes', { max: MAX_TOOTH_NOTES })),
  // v1.16 P12 recession set — the implant-only P13 check (implant_status) is a service rule (422).
  body('phenotype').optional({ values: 'null' }).isIn(PHENOTYPES).withMessage(msg('validation.invalid_value', 'phenotype')),
  nullableInt('ktw_b', KTW_RANGE),
  nullableInt('ktw_l', KTW_RANGE),
  nullableInt('miller_b', MILLER_RANGE),
  nullableInt('miller_l', MILLER_RANGE),
  nullableBoolean('cej_visible_b'),
  nullableBoolean('cej_visible_l'),
  nullableBoolean('step_b'),
  nullableBoolean('step_l'),
  body('implant_status').optional({ values: 'null' }).isIn(IMPLANT_STATUSES).withMessage(msg('validation.invalid_value', 'implant_status')),
  body('sites').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'sites')),
  body('sites')
    .optional({ values: 'null' })
    .custom((value: Record<string, unknown>) => Object.keys(value).every((key) => (SITE_CODES as readonly string[]).includes(key)))
    .withMessage(msg('validation.invalid_value', 'sites')),
  ...siteRules,
  body('expected_updated_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'expected_updated_at')),
];

/** 021 US10 (FR-067, R21): a non-empty list of layers, each one of `COPY_LAYERS`, no repeats. */
export const validateCopyLayers = [
  uuidParam('id'),
  body('layers')
    .isArray({ min: 1 })
    .withMessage(msg('validation.invalid_value', 'layers'))
    .bail()
    .custom((value: unknown[]) => value.every((v) => (COPY_LAYERS as readonly string[]).includes(v as string)) && new Set(value).size === value.length)
    .withMessage(msg('validation.invalid_value', 'layers')),
  uuidBody('source_exam_id', true),
];

/** 021 US11 (FR-071-078) — risk factors, radiographic bone loss, confirm/override and the chosen recall interval. */
export const validateAssessment = [
  uuidParam('id'),
  body('smoking').optional({ values: 'null' }).isIn(SMOKING_STATUSES).withMessage(msg('validation.invalid_value', 'smoking')),
  body('diabetes').optional({ values: 'null' }).isIn(DIABETES_STATUSES).withMessage(msg('validation.invalid_value', 'diabetes')),
  body('hba1c').optional({ values: 'null' }).isFloat({ min: 3.0, max: 20.0 }).withMessage(msg('validation.invalid_value', 'hba1c')).toFloat(),
  body('hba1c_date').optional({ values: 'null' }).matches(DATE_ONLY).withMessage(msg('validation.invalid_date', 'hba1c_date')),
  nullableInt('teeth_lost_perio', { min: 0, max: 32 }),
  nullableInt('bone_loss_pct', { min: 0, max: 100 }),
  body('diagnosis').optional({ values: 'null' }).isIn(PERIO_DIAGNOSES).withMessage(msg('validation.invalid_value', 'diagnosis')),
  body('stage').optional({ values: 'null' }).isIn(PERIO_STAGES).withMessage(msg('validation.invalid_value', 'stage')),
  body('extent').optional({ values: 'null' }).isIn(PERIO_EXTENTS).withMessage(msg('validation.invalid_value', 'extent')),
  body('grade').optional({ values: 'null' }).isIn(PERIO_GRADES).withMessage(msg('validation.invalid_value', 'grade')),
  body('override_reasons').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'override_reasons')),
  body('recall_interval_months')
    .optional({ values: 'null' })
    .custom((value: unknown) => (RECALL_INTERVALS as readonly number[]).includes(value as number))
    .withMessage(msg('validation.invalid_value', 'recall_interval_months')),
  body('confirm').optional().isBoolean().withMessage(msg('validation.invalid_value', 'confirm')).toBoolean(),
];

export const validateUndoCopy = [
  uuidParam('id'),
  query('layers')
    .custom((value: unknown) => typeof value === 'string' && value.length > 0)
    .withMessage(msg('validation.invalid_value', 'layers'))
    .bail()
    .custom((value: string) => {
      const list = value.split(',');
      return list.every((v) => (COPY_LAYERS as readonly string[]).includes(v)) && new Set(list).size === list.length;
    })
    .withMessage(msg('validation.invalid_value', 'layers')),
];
