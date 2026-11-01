import { body, query } from 'express-validator';
import { clinicMoney, enumIn, msg, optionalString, pagination, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import {
  ADDITIONAL_COST_KINDS, ADDITIONAL_COST_STATUSES, CLINICAL_REASON_MAX, CLINICAL_REASON_MIN, CONSENT_GIVERS, CONSENT_METHODS, CONSENT_OUTCOMES,
  DESCRIPTION_MAX, FINANCIAL_DECISIONS, GIVER_NAME_MAX, NOTE_MAX,
} from './additional-cost.constants';

/** `GET /treatment-plans/:id/additional-costs`, `POST /additional-costs/:id/withdraw`. */
export const validatePlanId = [uuidParam('id')];
export const validateWithdraw = [uuidParam('id')];

/** `POST /treatment-plans/:id/additional-costs`: what, the medical reason (3-1000), the proposed amount above zero. */
export const validateRequestCost = [
  uuidParam('id'),
  enumIn('kind', ADDITIONAL_COST_KINDS, false),
  uuidBody('service_id', true),
  uuidBody('encounter_id', true),
  body('tooth_number').optional({ values: 'null' }).isInt({ min: 1, max: 85 }).withMessage(msg('validation.invalid_value', 'tooth_number')).toInt(),
  optionalString('description', DESCRIPTION_MAX),
  reasonText('clinical_reason', CLINICAL_REASON_MIN, CLINICAL_REASON_MAX),
  clinicMoney('proposed_amount', { optional: false }),
  body('proposed_amount').custom((value) => Number(value) > 0).withMessage(msg('validation.invalid_value', 'proposed_amount')),
];

/** `POST /additional-costs/:id/consent`: who consented and how; a guardian is named; the signed document is optional. */
export const validateConsent = [
  uuidParam('id'),
  enumIn('outcome', CONSENT_OUTCOMES, false),
  enumIn('given_by', CONSENT_GIVERS, false),
  optionalString('giver_name', GIVER_NAME_MAX),
  body('giver_name')
    .custom((value, { req }) => req.body?.given_by !== 'guardian' || (typeof value === 'string' && value.trim() !== ''))
    .withMessage(msg('validation.required', 'giver_name')),
  enumIn('method', CONSENT_METHODS, false),
  uuidBody('document_id', true),
];

/** `POST /additional-costs/:id/decision`: approve or reject; a rejection says why. */
export const validateDecision = [
  uuidParam('id'),
  enumIn('decision', FINANCIAL_DECISIONS, false),
  optionalString('note', NOTE_MAX),
  body('note')
    .custom((value, { req }) => req.body?.decision !== 'rejected' || (typeof value === 'string' && value.trim().length >= 3))
    .withMessage(msg('validation.required', 'note')),
];

/** `GET /additional-costs?status=`: the queue. */
export const validateQueue = [
  query('status').optional().isIn(ADDITIONAL_COST_STATUSES as readonly string[]).withMessage(msg('validation.invalid_value', 'status')),
  query('patient_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'patient_id')),
  ...pagination(),
];
