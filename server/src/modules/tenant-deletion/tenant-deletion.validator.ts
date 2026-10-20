import { body } from 'express-validator';
import { msg } from '../../shared/validation';

/** 034 (contracts/api.md *Clinic API*): the Owner's confirmation — the address name typed and how a copy is kept. */
export const validateConfirm = [
  body('slug').isString().trim().isLength({ min: 1, max: 63 }).withMessage(msg('validation.required', 'slug')),
  body('copy').isIn(['export_downloaded', 'kept_elsewhere']).withMessage(msg('validation.invalid_value', 'copy')),
];
