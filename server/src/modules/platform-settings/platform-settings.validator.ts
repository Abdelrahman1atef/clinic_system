import { body } from 'express-validator';
import { msg } from '../../shared/validation';

export const validateSettings = [
  body('passkey_required').exists().withMessage(msg('validation.required', 'passkey_required')).bail().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'passkey_required')),
];
