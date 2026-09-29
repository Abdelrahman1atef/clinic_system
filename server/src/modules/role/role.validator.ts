import { body } from 'express-validator';
import { msg, optionalString, requiredString, uuidBody, uuidParam } from '../../shared/validation';
import { validateGrantList } from '../permission/permission.validator';

const SLUG_PATTERN = /^[a-z0-9_]+$/;

export const validateRoleId = [uuidParam('id')];

export const validateCreateRole = [
  requiredString('name', 100),
  body('slug').trim().notEmpty().withMessage(msg('validation.required', 'slug')).bail()
    .matches(SLUG_PATTERN).withMessage(msg('validation.invalid_value', 'slug')),
  optionalString('description', 1000),
  uuidBody('copy_from_role_id', true),
];

export const validateUpdateRole = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'name', { max: 100 })),
  body('slug').optional().trim().matches(SLUG_PATTERN).withMessage(msg('validation.invalid_value', 'slug')),
  optionalString('description', 1000),
];

export const validateSetPermissions = [uuidParam('id'), ...validateGrantList('permissions')];
