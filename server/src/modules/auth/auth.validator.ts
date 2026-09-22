import { body } from 'express-validator';
import { msg, optionalBoolean, requiredEmail, strongPassword } from '../../shared/validation';

export const validateLogin = [
  requiredEmail('email'),
  body('password').notEmpty().withMessage(msg('validation.required', 'password')),
];

export const validateRefresh = [body('refresh_token').isString().notEmpty().withMessage(msg('validation.required', 'refresh_token'))];

export const validateLogout = [
  body('refresh_token').optional({ values: 'null' }).isString().withMessage(msg('validation.invalid_value', 'refresh_token')),
  optionalBoolean('all'),
];

export const validateForgotPassword = [requiredEmail('email')];

export const validateResetPassword = [
  body('token').trim().notEmpty().withMessage(msg('validation.required', 'token')),
  strongPassword('newPassword'),
];
