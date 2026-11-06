import { body, query } from 'express-validator';
import { enumIn, msg, uuidBody, uuidParam } from '../../shared/validation';
import { REPORT_KINDS, REPORT_FORMATS, EXPORT_FORMATS, COHORT_KINDS, COHORT_FORMATS, COHORT_EXAM_TYPES, BUSINESS_REPORT, NON_PATIENT_KINDS, PRINTABLE_TABS } from './clinical-exchange.constants';

const isBusinessReport = body('kind').equals(BUSINESS_REPORT);
// v1.63.16 (062 FR-052): the cash summary and the money slips are about no patient either - they print as a PDF and need no `report` tab.
const isNonPatientReport = body('kind').isIn([...NON_PATIENT_KINDS]);
const isPatientReport = body('kind').not().isIn([...NON_PATIENT_KINDS]);

/** A calendar day `YYYY-MM-DD` that exists. */
const optionalDay = (field: string) =>
  body(field)
    .optional({ values: 'null' })
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage(msg('validation.invalid_date', field));

/**
 * contracts/endpoints.md `POST /report-events` body. 025 (rule 15): `business_report` — a printed *Reports* tab — has no
 * patient; it names the tab (`report`, required), prints as a PDF and may carry its period (`from`, `to`).
 */
export const validateReportEvent = [
  enumIn('kind', REPORT_KINDS, false),
  // `.if()` gates the validators after it: a patient report needs its patient, a business report may leave it out.
  body('patient_id').if(isPatientReport).isUUID().withMessage(msg('validation.invalid_uuid', 'patient_id')),
  body('patient_id').if(isNonPatientReport).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'patient_id')),
  uuidBody('subject_id', true),
  enumIn('format', REPORT_FORMATS, false),
  body('format').if(isNonPatientReport).equals('pdf').withMessage(msg('validation.invalid_value', 'format', { values: 'pdf' })),
  body('report')
    .if(isBusinessReport)
    .exists({ values: 'null' })
    .withMessage(msg('validation.required', 'report'))
    .bail()
    .isIn([...PRINTABLE_TABS])
    .withMessage(msg('validation.invalid_value', 'report', { values: PRINTABLE_TABS.join(', ') })),
  optionalDay('from'),
  optionalDay('to'),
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
  body('exam_type').optional().isIn(COHORT_EXAM_TYPES as unknown as string[]).withMessage(msg('validation.invalid_value', 'exam_type')),
];

export const validateImportPatientId = [uuidParam('id')];

export const validateImportId = [uuidParam('id')];

export const validateApplyImport = [
  uuidParam('id'),
  body('item_ids').isArray().withMessage(msg('validation.invalid_value', 'item_ids')),
  body('confirm_mismatch').optional().isBoolean(),
];
