import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, requiredString, uuidBody, uuidParam } from '../../shared/validation';

/** 079 WP-12 T080-01: the department routes. `branch_id` is a body field on create and a query filter on list. */
export const validateDepartmentId = [uuidParam('id')];

export const validateListDepartments = [
  query('branch_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id')),
];

export const validateCreateDepartment = [
  uuidBody('branch_id'),
  requiredString('name', 120),
  optionalString('name_ar', 120),
  enumIn('status', ['active', 'inactive']),
];

export const validateUpdateDepartment = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 120 }).withMessage(msg('validation.max_length', 'name', { max: 120 })),
  optionalString('name_ar', 120),
  enumIn('status', ['active', 'inactive']),
  // The branch is not patchable: a department belongs to one branch for its whole life, and moving it would carry its
  // memberships and services across a boundary their own checks still name the old side of.
  body('branch_id').not().exists().withMessage(msg('validation.invalid_value', 'branch_id')),
];

export const validateDepartmentMember = [uuidParam('id'), uuidBody('user_id')];
export const validateDepartmentService = [uuidParam('id'), uuidBody('service_id')];
export const validateDepartmentMemberId = [uuidParam('id'), uuidParam('userId')];
export const validateDepartmentServiceId = [uuidParam('id'), uuidParam('serviceId')];
