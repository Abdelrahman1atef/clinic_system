import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

/** 034 (contracts/api.md): a custom domain — its form and ownership are checked by the service. */
export const validateAddDomain = [body('host').isString().trim().isLength({ min: 1, max: 253 }).withMessage(msg('validation.required', 'host'))];

export const validateDomainId = [uuidParam('id')];
