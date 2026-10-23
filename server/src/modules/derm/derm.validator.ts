import { body } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import {
  ABCDE_FIELDS,
  ANSWER_VALUES,
  BIOPSY_METHOD_VALUES,
  BODY_SITE_VALUES,
  BORDER_VALUES,
  COLOUR_VALUES,
  DIAGNOSIS_TEXT_MAX,
  DISTRIBUTION_VALUES,
  INFORMED_HOW_VALUES,
  LABORATORY_MAX,
  LESION_STATUS_VALUES,
  LESION_TYPE_VALUES,
  MARGINS_VALUES,
  MAX_TREATED_LESIONS,
  NOTE_MAX,
  SETTINGS_KIND_VALUES,
  SIDE_VALUES,
  SIZE_MAX_MM,
  SIZE_MIN_MM,
  SPECIMEN_LABEL_MAX,
  TITLE_MAX,
  VIEW_VALUES,
} from './derm.constants';

/** 038 (MVP v1.34 §27.4): every dermatology write is validated here; the service checks what needs the database. */

const isoDay = (field: string, optional = false) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain.exists({ values: 'null' }).withMessage(msg('validation.required', field)))
    .bail()
    .isISO8601({ strict: true })
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .isLength({ min: 10, max: 10 })
    .withMessage(msg('validation.invalid_date', field));
};

const fraction = (field: string, optional: boolean) => {
  const chain = body(field);
  return (optional ? chain.optional() : chain.exists().withMessage(msg('validation.required', field)))
    .bail()
    .isFloat({ min: 0, max: 1 })
    .withMessage(msg('validation.invalid_value', field))
    .toFloat();
};

const sizeMm = (field = 'size_mm') =>
  body(field)
    .optional({ values: 'null' })
    .isFloat({ min: SIZE_MIN_MM, max: SIZE_MAX_MM })
    .withMessage(msg('errors.derm_size_invalid', field, { min: SIZE_MIN_MM, max: SIZE_MAX_MM }))
    .toFloat()
    .customSanitizer((v: number) => Math.round(v * 10) / 10);

const required = (field: string, values: readonly string[]) => enumIn(field, values, false);

const lesionBody = (optional: boolean) => [
  optional ? enumIn('body_site', BODY_SITE_VALUES) : required('body_site', BODY_SITE_VALUES),
  enumIn('side', SIDE_VALUES),
  optional ? enumIn('view', VIEW_VALUES) : required('view', VIEW_VALUES),
  fraction('pos_x', optional),
  fraction('pos_y', optional),
  optional ? enumIn('lesion_type', LESION_TYPE_VALUES) : required('lesion_type', LESION_TYPE_VALUES),
  sizeMm(),
  body('colour').optional({ values: 'null' }).isIn(COLOUR_VALUES).withMessage(msg('validation.invalid_value', 'colour')),
  body('border').optional({ values: 'null' }).isIn(BORDER_VALUES).withMessage(msg('validation.invalid_value', 'border')),
  body('distribution').optional({ values: 'null' }).isIn(DISTRIBUTION_VALUES).withMessage(msg('validation.invalid_value', 'distribution')),
  optionalString('note', NOTE_MAX),
];

export const validatePatientId = [uuidParam('patientId')];
export const validateLesionId = [uuidParam('id')];

export const validateCreateLesion = [uuidParam('patientId'), ...lesionBody(false), uuidBody('encounter_id', true)];

export const validateUpdateLesion = [
  uuidParam('id'),
  ...lesionBody(true),
  enumIn('status', LESION_STATUS_VALUES),
  isoDay('status_on', true),
  body('clinical_concern').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'clinical_concern')),
  body('expected_updated_at').optional().isISO8601().withMessage(msg('validation.invalid_value', 'expected_updated_at')),
];

export const validateObservation = [
  uuidParam('id'),
  isoDay('observed_on'),
  sizeMm(),
  ...ABCDE_FIELDS.map((f) => enumIn(f, ANSWER_VALUES)),
  optionalString('dermoscopy_note', NOTE_MAX),
  optionalString('note', NOTE_MAX),
  uuidBody('encounter_id', true),
];

/** Multipart fields arrive as strings: the booleans and ids are checked as text. */
export const validatePhoto = [
  uuidParam('id'),
  body('observation_id').optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_value', 'observation_id')),
  body('encounter_id').optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_value', 'encounter_id')),
  optionalString('title', TITLE_MAX),
  body('verbal_consent').optional().isIn(['true', 'false', true, false]).withMessage(msg('validation.invalid_value', 'verbal_consent')),
];

export const validatePhotoId = [uuidParam('id'), uuidParam('photoId')];

export const validateBiopsy = [
  uuidParam('id'),
  isoDay('taken_on'),
  required('method', BIOPSY_METHOD_VALUES),
  optionalString('laboratory', LABORATORY_MAX),
  optionalString('specimen_label', SPECIMEN_LABEL_MAX),
  uuidBody('encounter_id', true),
  uuidBody('procedure_id', true),
];

export const validateResult = [
  uuidParam('id'),
  isoDay('resulted_on'),
  uuidBody('diagnosis_item_id', true),
  optionalString('diagnosis_text', DIAGNOSIS_TEXT_MAX),
  required('margins', MARGINS_VALUES),
  uuidBody('report_document_id', true),
];

export const validateNotified = [uuidParam('id'), isoDay('patient_informed_on'), required('patient_informed_how', INFORMED_HOW_VALUES)];

export const validateCancel = [uuidParam('id'), reasonText('reason', 3, 300)];

export const validateProcedureId = [uuidParam('procedureId')];

export const validateSettings = [
  uuidParam('procedureId'),
  required('kind', SETTINGS_KIND_VALUES),
  body('settings').optional().isObject().withMessage(msg('errors.derm_settings_invalid', 'settings')),
  body('lesion_ids').optional().isArray({ max: MAX_TREATED_LESIONS }).withMessage(msg('validation.invalid_value', 'lesion_ids')),
  body('lesion_ids.*').isUUID().withMessage(msg('validation.invalid_value', 'lesion_ids')),
];

const consentChoice = (field: string) =>
  body(field).exists().withMessage(msg('validation.required', field)).bail().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', field)).toBoolean();

export const validateConsent = [
  uuidParam('patientId'),
  consentChoice('clinical_record'),
  consentChoice('teaching'),
  consentChoice('publication'),
  isoDay('consented_on'),
  uuidBody('signed_document_id', true),
];

export const validateConsentId = [uuidParam('id')];
export const validateWithdraw = [uuidParam('id'), isoDay('withdrawn_on', true)];
