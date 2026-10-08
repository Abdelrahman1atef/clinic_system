import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';
import { CONSENT_FIELDS } from './consent.constants';

/**
 * 023 contracts/endpoints.md *Consent*: each flag optional, a real boolean when sent (null or `"true"` is refused);
 * that at least one is sent is checked by the service (`consent.nothing_to_change`).
 */
const flag = (field: string) =>
  body(field).optional().custom((value) => typeof value === 'boolean').withMessage(msg('validation.invalid_value', field));

export const validateConsentPatient = [uuidParam('id')];

export const validateUpdateConsent = [uuidParam('id'), ...CONSENT_FIELDS.map(flag)];
