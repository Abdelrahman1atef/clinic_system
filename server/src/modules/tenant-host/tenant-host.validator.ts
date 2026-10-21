import { param, query } from 'express-validator';
import { msg } from '../../shared/validation';

/** 034 (contracts/api.md *Public*): a host name (with an optional port) and an address name. */
export const validateHostQuery = [query('host').isString().isLength({ min: 1, max: 260 }).matches(/^[A-Za-z0-9.-]+(?::\d{1,5})?$/).withMessage(msg('validation.invalid_value', 'host'))];

export const validateSlugParam = [param('slug').isString().matches(/^[a-z0-9-]{1,40}$/).withMessage(msg('validation.invalid_value', 'slug'))];
