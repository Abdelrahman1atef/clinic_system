import { query } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';

export const validateSearch = [query('q').isString().trim().isLength({ min: 3, max: 100 }).withMessage(msg('validation.min_length', 'q', { min: 3 }))];
export const validateSupportAction = [uuidParam('userId'), reasonText('reason', 1, 500)];
export const validateFactorReset = [uuidParam('id'), uuidParam('userId'), reasonText('reason', 1, 500)];

/** 035 (§6 rule 31): a person's shared factor — the identity and a reason. */
export const validateIdentityFactorReset = [uuidParam('id'), reasonText('reason', 1, 500)];
