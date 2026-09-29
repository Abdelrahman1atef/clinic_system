import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, pagination, uuidBody, uuidParam } from '../../shared/validation';
import { isValidToothNumber } from '../../shared/teeth';
import { DOCUMENT_CATEGORIES, ARCHIVED_FILTERS, MAX_TEETH, MAX_TITLE, MAX_DESCRIPTION } from './document.constants';

const toothNumbersSanitizer = (value: unknown): number[] => {
  if (value === undefined || value === null || value === '') return [];
  const raw: string[] = Array.isArray(value)
    ? value.flatMap((v) => String(v).split(','))
    : String(value).split(',');
  return raw.map((v) => v.trim()).filter(Boolean).map(Number);
};

const toothNumbersBody = (field = 'tooth_numbers') =>
  body(field)
    .optional({ values: 'null' })
    .customSanitizer(toothNumbersSanitizer)
    .custom((arr: number[]) => arr.length <= MAX_TEETH && arr.every((n) => Number.isInteger(n) && isValidToothNumber(n)))
    .withMessage(msg('validation.invalid_value', field));

export const validateUpload = [
  uuidBody('patient_id', false),
  enumIn('category', DOCUMENT_CATEGORIES, false),
  optionalString('title', MAX_TITLE),
  optionalString('description', MAX_DESCRIPTION),
  uuidBody('encounter_id', true),
  body('is_private').optional({ values: 'null' }).toBoolean(),
  toothNumbersBody(),
  body('file').custom((_value, { req }) => !!req.file).withMessage(msg('errors.document_file_required', 'file')),
];

export const validateUpdate = [
  uuidParam('id'),
  enumIn('category', DOCUMENT_CATEGORIES, true),
  optionalString('title', MAX_TITLE),
  optionalString('description', MAX_DESCRIPTION),
  uuidBody('encounter_id', true),
  body('is_private').optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', 'is_private')).toBoolean(),
  body('tooth_numbers')
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', 'tooth_numbers'))
    .bail()
    .custom((arr: unknown[]) => arr.length <= MAX_TEETH && arr.every((n) => Number.isInteger(n) && isValidToothNumber(n as number)))
    .withMessage(msg('validation.invalid_value', 'tooth_numbers')),
];

export const validateList = [
  uuidParam('patientId'),
  query('category').optional().isIn(DOCUMENT_CATEGORIES as unknown as string[]).withMessage(msg('validation.invalid_value', 'category')),
  query('encounter_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'encounter_id')),
  query('archived').optional().isIn(ARCHIVED_FILTERS as unknown as string[]).withMessage(msg('validation.invalid_value', 'archived')),
  query('tooth')
    .optional()
    .isInt()
    .withMessage(msg('validation.invalid_value', 'tooth_numbers'))
    .toInt()
    .custom((n: number) => isValidToothNumber(n))
    .withMessage(msg('validation.invalid_value', 'tooth_numbers')),
  ...pagination(),
];

export const validatePatientId = [uuidParam('patientId')];

export const validateDocumentId = [uuidParam('id')];

export const validateDownload = [uuidParam('id'), query('inline').optional().isBoolean().toBoolean()];
