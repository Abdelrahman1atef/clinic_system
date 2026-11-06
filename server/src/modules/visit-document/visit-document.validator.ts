import { body, param } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { BODY_MAX, BODY_MIN, DOCUMENT_KINDS, REASON_MAX, REASON_MIN, TEMPLATE_KINDS, TEMPLATE_MAX } from './visit-document.constants';

/** v1.63.14 (MVP §29.3): validators of the visit document routes. The sick leave is not built: `kind` accepts `medical_report` only and a rest-days field is not a known field. */

export const validateEncounterId = [uuidParam('encounterId')];
export const validatePatientId = [uuidParam('patientId')];
export const validateId = [uuidParam('id')];

const length = (value: unknown) => (typeof value === 'string' ? value.trim().length : 0);

/** `POST /encounters/:encounterId/visit-documents`: a medical report - the doctor's text in Arabic, English or both (20-4000 characters each, at least one), and the report it corrects. */
export const validateIssue = [
  uuidParam('encounterId'),
  enumIn('kind', DOCUMENT_KINDS, false),
  optionalString('body_ar', BODY_MAX + 1000),
  optionalString('body_en', BODY_MAX + 1000),
  body('body_en')
    .custom((_value, { req }) => length(req.body?.body_en) > 0 || length(req.body?.body_ar) > 0)
    .withMessage(msg('validation.required', 'body_en')),
  body('body_ar')
    .custom((value) => length(value) === 0 || (length(value) >= BODY_MIN && length(value) <= BODY_MAX))
    .withMessage(msg('validation.invalid_value', 'body_ar')),
  body('body_en')
    .custom((value) => length(value) === 0 || (length(value) >= BODY_MIN && length(value) <= BODY_MAX))
    .withMessage(msg('validation.invalid_value', 'body_en')),
  uuidBody('supersedes_id', true),
];

/** `POST /visit-documents/:id/cancel` and `/correct`: a mandatory reason (3-300). */
export const validateReason = [uuidParam('id'), reasonText('reason', REASON_MIN, REASON_MAX)];

/** `PUT /visit-document-templates/:kind`: both languages. */
export const validateTemplate = [
  param('kind').isIn([...TEMPLATE_KINDS]).withMessage(msg('validation.invalid_value', 'kind')),
  body('body_en').isString().withMessage(msg('validation.required', 'body_en')).bail().trim().notEmpty().withMessage(msg('validation.required', 'body_en')).isLength({ max: TEMPLATE_MAX }).withMessage(msg('validation.max_length', 'body_en', { max: TEMPLATE_MAX })),
  body('body_ar').isString().withMessage(msg('validation.required', 'body_ar')).bail().trim().notEmpty().withMessage(msg('validation.required', 'body_ar')).isLength({ max: TEMPLATE_MAX }).withMessage(msg('validation.max_length', 'body_ar', { max: TEMPLATE_MAX })),
];

export const validateKind = [param('kind').isIn([...TEMPLATE_KINDS]).withMessage(msg('validation.invalid_value', 'kind'))];
