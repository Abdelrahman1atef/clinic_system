import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, reasonText, uuidBody, uuidParam } from '../../shared/validation';

/** 034 (contracts/api.md *Clinic API*): data-subject request inputs (MVP v1.30 §25 L11). */
export const DATA_REQUEST_TYPES = ['access', 'correction', 'erasure', 'objection'] as const;
export const DATA_REQUEST_CHANNELS = ['in_person', 'phone', 'email', 'whatsapp', 'letter', 'other'] as const;
export const DATA_REQUEST_STATUSES = ['received', 'in_progress', 'completed', 'refused'] as const;

export const validateList = [
  query('status').optional().isIn([...DATA_REQUEST_STATUSES]).withMessage(msg('validation.invalid_value', 'status')),
  query('type').optional().isIn([...DATA_REQUEST_TYPES]).withMessage(msg('validation.invalid_value', 'type')),
  query('overdue').optional().isBoolean().withMessage(msg('validation.invalid_value', 'overdue')).toBoolean(),
];

export const validateId = [uuidParam('id')];

export const validateCreate = [
  uuidBody('patient_id', true),
  optionalString('requester_name', 120),
  enumIn('type', DATA_REQUEST_TYPES, false),
  enumIn('channel', DATA_REQUEST_CHANNELS, false),
  body('received_at').isISO8601({ strict: true }).withMessage(msg('validation.invalid_date', 'received_at')),
  optionalString('notes', 1000),
];

export const validateUpdate = [
  uuidParam('id'),
  enumIn('status', DATA_REQUEST_STATUSES),
  optionalString('decision_reason', 500),
  optionalString('notes', 1000),
];

export const validateExtend = [uuidParam('id'), reasonText('reason', 3, 500)];
