import { body } from 'express-validator';
import { PLATFORM_ROLES } from '../../config/platform-permissions';
import { enumIn, msg, requiredEmail, requiredString, uuidParam } from '../../shared/validation';

export const validateAdminId = [uuidParam('id')];

export const validateInviteAdmin = [requiredString('name', 120), requiredEmail('email'), enumIn('role', PLATFORM_ROLES, false)];

export const validateUpdateAdmin = [
  uuidParam('id'),
  enumIn('role', PLATFORM_ROLES, true),
  enumIn('status', ['active', 'deactivated'], true),
  body().custom((value: { role?: unknown; status?: unknown }) => value?.role !== undefined || value?.status !== undefined).withMessage(msg('validation.required', 'role')),
];
