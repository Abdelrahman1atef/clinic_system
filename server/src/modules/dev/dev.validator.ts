import { body } from 'express-validator';
import { msg } from '../../shared/validation';

export const validateQuickLogin = [
  body('user_id')
    .notEmpty()
    .withMessage(msg('validation.required', 'user_id'))
    .bail()
    .isUUID()
    .withMessage(msg('validation.invalid_uuid', 'user_id')),
];
