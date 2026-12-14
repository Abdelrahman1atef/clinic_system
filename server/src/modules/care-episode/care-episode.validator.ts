import { body, param, query } from 'express-validator';

export const assignmentReason = [
  body('expected_revision').isInt({ min: 1 }).toInt(),
  body('target_user_id').isUUID(),
  body('idempotency_key').isString().trim().isLength({ min: 8, max: 128 }),
  body('reason_category').isString().trim().isLength({ min: 1, max: 48 }),
  body('reason').isString().trim().isLength({ min: 10, max: 500 }),
  body('evidence_reference').optional().isString().trim().isLength({ max: 255 }),
];

export const parentId = (name: string) => param(name).isUUID();
export const assignmentTargetsQuery = [
  query('parent_type').isIn(['appointment', 'encounter']),
  query('parent_id').isUUID(),
  query('kind').isIn(['provider', 'receptionist']),
];
export const takeoverBody = [
  body('expected_revision').isInt({ min: 1 }).toInt(),
  body('idempotency_key').isString().trim().isLength({ min: 8, max: 128 }),
  body('reason').isString().trim().isLength({ min: 10, max: 500 }),
  body('confirm').isBoolean().toBoolean(),
];
