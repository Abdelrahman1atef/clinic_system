import { body, query } from 'express-validator';
import { enumIn, msg, uuidBody, uuidParam } from '../../shared/validation';
import { REPORT_KINDS, REPORT_FORMATS, EXPORT_FORMATS, COHORT_KINDS, COHORT_FORMATS } from './clinical-exchange.constants';

/** contracts/endpoints.md `POST /report-events` body. */
export const validateReportEvent = [
  enumIn('kind', REPORT_KINDS, false),
  uuidBody('patient_id', false),
  uuidBody('subject_id', true),
  enumIn('format', REPORT_FORMATS, false),
];

export const validatePatientExport = [
  uuidParam('id'),
  query('format').optional().isIn(EXPORT_FORMATS as unknown as string[]).withMessage(msg('validation.invalid_value', 'format')),
  query('parts').optional().isString(),
  query('anonymise').optional().isIn(['true', 'false']).withMessage(msg('validation.invalid_value', 'anonymise')),
];

export const validatePerioExport = [uuidParam('id'), query('format').optional().equals('qr')];

export const validateCohortExport = [
  body('kind').isIn(COHORT_KINDS as unknown as string[]).withMessage(msg('validation.invalid_value', 'kind')),
  body('from').isISO8601().withMessage(msg('validation.invalid_value', 'from')),
  body('to').isISO8601().withMessage(msg('validation.invalid_value', 'to')),
  body('format').isIn(COHORT_FORMATS as unknown as string[]).withMessage(msg('validation.invalid_value', 'format')),
];

export const validateImportPatientId = [uuidParam('id')];

export const validateImportId = [uuidParam('id')];

export const validateApplyImport = [
  uuidParam('id'),
  body('item_ids').isArray().withMessage(msg('validation.invalid_value', 'item_ids')),
  body('confirm_mismatch').optional().isBoolean(),
];
