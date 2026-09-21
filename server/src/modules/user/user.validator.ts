import { body } from 'express-validator';
import {
  enumIn, msg, optionalBoolean, optionalEmail, optionalString, requiredEmail, requiredString, strongPassword, uuidBody, uuidParam,
  uuidArray,
} from '../../shared/validation';
import { USER_STATUSES } from './user.constants';

export const validateUserId = [uuidParam('id')];

export const validateCreateUser = [
  uuidBody('organization_id', true), // ignored: the actor's organisation is used (tenant isolation)
  uuidBody('branch_id'),
  uuidArray('role_ids', 1), // spec §6 rule 3: at least one role
  requiredEmail('email'),
  strongPassword('password'),
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  optionalString('phone', 30),
  optionalString('avatar', 2048),
  optionalBoolean('is_provider'),
  optionalString('specialty', 100),
  optionalString('license_number', 50),
  enumIn('status', USER_STATUSES),
];

export const validateUpdateUser = [
  uuidParam('id'),
  uuidBody('branch_id', true),
  optionalEmail('email'),
  strongPassword('password', true),
  body('first_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'first_name', { max: 100 })),
  body('last_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'last_name', { max: 100 })),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  optionalString('phone', 30),
  optionalString('avatar', 2048),
  optionalBoolean('is_provider'),
  optionalString('specialty', 100),
  optionalString('license_number', 50),
  enumIn('status', USER_STATUSES),
];

export const validateAssignRoles = [uuidParam('id'), uuidArray('role_ids', 1)];
