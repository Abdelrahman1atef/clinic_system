import { body, query } from 'express-validator';
import { msg, pagination, uuidBody, uuidParam } from '../../shared/validation';
import { IMPORT_MAX_CELL_LENGTH, IMPORT_MAX_COLUMNS, IMPORT_MAX_FILE_NAME_LENGTH, IMPORT_MAX_ROWS } from './patient-import.constants';

export const validateImportId = [uuidParam('id')];

export const validateListImports = [...pagination()];

export const validatePreview = [
  uuidBody('branch_id'),
  body('file_name').trim().notEmpty().withMessage(msg('validation.required', 'file_name')).bail().isLength({ max: IMPORT_MAX_FILE_NAME_LENGTH }).withMessage(msg('validation.max_length', 'file_name', { max: IMPORT_MAX_FILE_NAME_LENGTH })),
  body('header').isArray({ min: 1, max: IMPORT_MAX_COLUMNS }).withMessage(msg('patient_import.missing_columns', 'header')).bail()
    .custom((arr: unknown[]) => arr.every((v) => typeof v === 'string')).withMessage(msg('patient_import.missing_columns', 'header')),
  body('rows').isArray({ min: 1, max: IMPORT_MAX_ROWS }).withMessage(msg('patient_import.too_many_rows', 'rows')).bail()
    .custom((rows: unknown[]) =>
      rows.every((r) => Array.isArray(r) && r.length <= IMPORT_MAX_COLUMNS && r.every((cell) => typeof cell === 'string' && cell.length <= IMPORT_MAX_CELL_LENGTH))
    ).withMessage(msg('patient_import.too_many_rows', 'rows')),
];

export const validateRows = [
  uuidParam('id'),
  query('group').isIn(['ready', 'duplicate', 'refused']).withMessage(msg('validation.invalid_value', 'group')),
  query('format').optional({ values: 'null' }).isIn(['csv']).withMessage(msg('validation.invalid_value', 'format')),
  ...pagination(),
];

export const validateApply = [
  uuidParam('id'),
  body('include_rows').optional({ values: 'null' }).isArray({ max: IMPORT_MAX_ROWS }).withMessage(msg('validation.invalid_value', 'include_rows')).bail()
    .custom((arr: unknown[]) => arr.every((v) => typeof v === 'number' && Number.isInteger(v))).withMessage(msg('validation.invalid_value', 'include_rows')),
];
