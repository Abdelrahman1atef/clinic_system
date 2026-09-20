import { body } from 'express-validator';
import { msg, requiredEmail, strongPassword } from '../../shared/validation';

export const validateLogin = [
  requiredEmail('email'),
  body('password').notEmpty().withMessage(msg('validation.required', 'password')),
];

export const validateResetPassword = [
  body('token').trim().notEmpty().withMessage(msg('validation.required', 'token')),
  strongPassword('newPassword'),
];
