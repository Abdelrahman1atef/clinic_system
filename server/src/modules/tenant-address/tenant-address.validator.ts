import { body } from 'express-validator';
import { msg } from '../../shared/validation';

/** 034 (contracts/api.md): the new address name — its format, reserved words and uniqueness are checked by the service. */
export const validateAddress = [body('slug').isString().trim().isLength({ min: 1, max: 60 }).withMessage(msg('validation.required', 'slug'))];
