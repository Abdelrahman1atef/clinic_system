import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';
import { CONSENT_FIELDS, STAFF_CONSENT_METHODS } from './consent.constants';

/**
 * 023 contracts/endpoints.md *Consent*: each flag optional, a real boolean when sent (null or `"true"` is refused);
 * that at least one is sent is checked by the service (`consent.nothing_to_change`).
 * 024 (research R15): `marketing_method` optional, one of in person / phone / signed form when sent — `patient_reply` is
 * the WhatsApp webhook's alone (MVP v1.19 §14 rule 20), so staff cannot record it.
 */
const flag = (field: string) =>
  body(field).optional().custom((value) => typeof value === 'boolean').withMessage(msg('validation.invalid_value', field));

const method = body('marketing_method')
  .optional()
  .custom((value) => typeof value === 'string' && (STAFF_CONSENT_METHODS as readonly string[]).includes(value))
  .withMessage(msg('consent.method_invalid', 'marketing_method'));

export const validateConsentPatient = [uuidParam('id')];

export const validateUpdateConsent = [uuidParam('id'), ...CONSENT_FIELDS.map(flag), method];
