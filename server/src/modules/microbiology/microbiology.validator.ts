import { body } from 'express-validator';
import { msg, optionalString, uuidBody, uuidParam } from '../../shared/validation';
import { isValidCounts, LABORATORY_MAX, NOTES_MAX, SITES_MAX } from './microbiology.constants';

const sampleDate = (optional: boolean) => {
  const chain = body('sample_date');
  return (optional ? chain.optional() : chain.exists().withMessage(msg('validation.required', 'sample_date')))
    .bail()
    .isISO8601()
    .withMessage(msg('validation.invalid_date', 'sample_date'));
};

const counts = () =>
  body('counts')
    .optional()
    .custom((value: unknown) => isValidCounts(value))
    .withMessage(msg('errors.microbiology_counts_invalid', 'counts'));

const sampleBody = (optional: boolean) => [
  uuidBody('encounter_id', true),
  sampleDate(optional),
  optionalString('sites', SITES_MAX),
  optionalString('laboratory', LABORATORY_MAX),
  counts(),
  optionalString('notes', NOTES_MAX),
];

export const validatePatientId = [uuidParam('patientId')];
export const validateCreateSample = [uuidParam('patientId'), ...sampleBody(false)];
export const validateSampleId = [uuidParam('id')];
export const validateUpdateSample = [uuidParam('id'), ...sampleBody(true)];
