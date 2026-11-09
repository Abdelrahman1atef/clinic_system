import { param, query } from 'express-validator';
import { msg, pagination, uuidParam } from '../../shared/validation';
import { AUDIT_ACTIONS } from './audit.constants';
import { ENTITY_TYPES } from './audit.registry';

const ENTITY_TYPE_PATTERN = /^[a-z_]+$/;

const isoDate = (field: string) =>
  query(field).optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', field)).toDate();

export const validateListAuditLogs = [
  query('entity_type').optional({ values: 'null' }).isIn(ENTITY_TYPES).withMessage(msg('validation.invalid_value', 'entity_type', { values: ENTITY_TYPES.join(', ') })),
  query('action').optional({ values: 'null' }).isIn(AUDIT_ACTIONS as string[]).withMessage(msg('validation.invalid_value', 'action', { values: AUDIT_ACTIONS.join(', ') })),
  query('user_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'user_id')),
  query('support_session').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'support_session')),
  isoDate('from'),
  isoDate('to'),
  query('format').optional({ values: 'null' }).isIn(['csv']).withMessage(msg('validation.invalid_value', 'format', { values: 'csv' })),
  ...pagination(),
];

export const validateEntityLogs = [
  param('type').matches(ENTITY_TYPE_PATTERN).withMessage(msg('validation.invalid_value', 'type')),
  uuidParam('id'),
  ...pagination(),
];

export const validateUserLogs = [uuidParam('id'), ...pagination()];
