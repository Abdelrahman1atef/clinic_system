import { body } from 'express-validator';
import { msg, uuidBody } from '../../shared/validation';

/**
 * T031-03 (079 WP-04): the registration's shape. The identifier is the 32 hex characters `generateIdentifier` produces - not an operator string, and
 * not the queue namespace - and the clinic is an id, because the console knows which clinic it is registering.
 */
export const validateRegister = [
  body('identifier')
    .isString()
    .withMessage(msg('validation.required', 'identifier'))
    .bail()
    .matches(/^[0-9a-f]{32}$/)
    .withMessage(msg('validation.invalid_value', 'identifier')),
  uuidBody('organization_id'),
];
