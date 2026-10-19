import { body } from 'express-validator';
import { msg } from '../../shared/validation';

/** 031 (contracts/clinic-api.md *Onboarding*): `POST /onboarding/hide` takes no fields — an empty body (or none) only. */
export const validateHide = [
  body().custom((value) => value === undefined || (typeof value === 'object' && value !== null && Object.keys(value).length === 0)).withMessage(msg('validation.invalid_value', 'body')),
];
