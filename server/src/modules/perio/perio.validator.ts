import { body, param } from 'express-validator';
import { msg, optionalString, uuidBody, uuidParam } from '../../shared/validation';
import { SITE_CODES } from '../../shared/perio';
import { DEPTH_RANGE, GRADE_RANGE, MARGIN_RANGE, MAX_EXAM_NOTES, MAX_TOOTH_NOTES } from './perio.constants';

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

export const validateStartExam = [
  uuidParam('patientId'),
  examDate(),
  uuidBody('examiner_id', true),
  uuidBody('encounter_id', true),
  optionalString('notes', MAX_EXAM_NOTES),
];

export const validateExamId = [uuidParam('id')];

export const validateUpdateExam = [
  uuidParam('id'),
  examDate(),
  uuidBody('examiner_id', true),
  uuidBody('encounter_id', true),
  optionalString('notes', MAX_EXAM_NOTES),
];

const siteRules = SITE_CODES.flatMap((code) => [
  body(`sites.${code}`).optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', `sites.${code}`)),
  nullableInt(`sites.${code}.probing_depth`, DEPTH_RANGE),
  nullableInt(`sites.${code}.gingival_margin`, MARGIN_RANGE),
  nullableBoolean(`sites.${code}.bleeding`),
  nullableBoolean(`sites.${code}.suppuration`),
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
  body('sites').optional({ values: 'null' }).isObject().withMessage(msg('validation.invalid_value', 'sites')),
  body('sites')
    .optional({ values: 'null' })
    .custom((value: Record<string, unknown>) => Object.keys(value).every((key) => (SITE_CODES as readonly string[]).includes(key)))
    .withMessage(msg('validation.invalid_value', 'sites')),
  ...siteRules,
  body('expected_updated_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'expected_updated_at')),
];
