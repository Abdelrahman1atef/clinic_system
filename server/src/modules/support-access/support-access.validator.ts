import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

export const SUPPORT_ACCESS_SETTINGS = ['allowed_with_notice', 'approval_required', 'off'] as const;

export const validateSetting = [body('setting').isIn([...SUPPORT_ACCESS_SETTINGS]).withMessage(msg('validation.invalid_value', 'setting'))];
export const validateSessionAction = [uuidParam('id')];
