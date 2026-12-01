import { body, param } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { BODY_MAX, BODY_MIN, DOCUMENT_KINDS, REASON_MAX, REASON_MIN, REST_KIND, TEMPLATE_KINDS, TEMPLATE_MAX } from './visit-document.constants';

/** MVP §29.3: validation for visit document routes. */

export const validateEncounterId = [uuidParam('encounterId')];
export const validatePatientId = [uuidParam('patientId')];
export const validateId = [uuidParam('id')];

const length = (value: unknown) => (typeof value === 'string' ? value.trim().length : 0);

/** Issue a medical report with a statement, or an Egyptian rest recommendation with calendar dates. */
export const validateIssue = [
  uuidParam('encounterId'),
  enumIn('kind', DOCUMENT_KINDS, false),
  ...['use_signature', 'use_stamp'].map((field) => body(field).optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', field))),
  optionalString('body_ar', BODY_MAX + 1000),
  optionalString('body_en', BODY_MAX + 1000),
  body('body_en')
    .custom((_value, { req }) => req.body?.kind === REST_KIND || length(req.body?.body_en) > 0 || length(req.body?.body_ar) > 0)
    .withMessage(msg('validation.required', 'body_en')),
  body('body_ar')
    .custom((value) => length(value) === 0 || (length(value) >= BODY_MIN && length(value) <= BODY_MAX))
    .withMessage(msg('validation.invalid_value', 'body_ar')),
  body('body_en')
    .custom((value) => length(value) === 0 || (length(value) >= BODY_MIN && length(value) <= BODY_MAX))
    .withMessage(msg('validation.invalid_value', 'body_en')),
  uuidBody('supersedes_id', true),
  ...(['rest_start', 'rest_end'] as const).map((field) =>
    body(field).custom((value, { req }) => req.body?.kind !== REST_KIND
      ? value === undefined
      : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) > 0)
      .withMessage(msg('validation.invalid_value', field))),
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

export const validateRestTemplateSelection = [
  body('template_id').isString().withMessage(msg('validation.required', 'template_id')).bail().isLength({ min: 1, max: 80 }).withMessage(msg('validation.invalid_value', 'template_id')),
];
