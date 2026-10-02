import { enumIn, uuidBody } from '../../shared/validation';
import { REPORT_KINDS, REPORT_FORMATS } from './clinical-exchange.constants';

/** contracts/endpoints.md `POST /report-events` body. */
export const validateReportEvent = [
  enumIn('kind', REPORT_KINDS, false),
  uuidBody('patient_id', false),
  uuidBody('subject_id', true),
  enumIn('format', REPORT_FORMATS, false),
];
