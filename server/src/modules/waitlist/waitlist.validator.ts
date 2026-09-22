import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, uuidBody, uuidParam } from '../../shared/validation';
import { WAITLIST_PREFERRED_TIMES, WAITLIST_STATUSES } from './waitlist.constants';

const preferredDate = body('preferred_date').optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'preferred_date'));
const priority = body('priority').optional({ values: 'null' }).isInt({ min: 0, max: 100 }).withMessage(msg('validation.invalid_value', 'priority')).toInt();

export const validateWaitlistId = [uuidParam('id')];

export const validateCreateWaitlist = [
  uuidBody('branch_id', true),
  uuidBody('patient_id'),
  uuidBody('provider_id', true),
  uuidBody('service_id', true),
  preferredDate,
  enumIn('preferred_time', WAITLIST_PREFERRED_TIMES),
  optionalString('notes', 2000),
  priority,
];

export const validateUpdateWaitlist = [
  uuidParam('id'),
  uuidBody('provider_id', true),
  uuidBody('service_id', true),
  preferredDate,
  enumIn('preferred_time', WAITLIST_PREFERRED_TIMES),
  enumIn('status', WAITLIST_STATUSES),
  optionalString('notes', 2000),
  priority,
];

export const validateListWaitlist = [
  query('branch_id').optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', 'branch_id')),
  query('status').optional({ values: 'null' }).isIn(WAITLIST_STATUSES as string[]).withMessage(msg('validation.invalid_value', 'status')),
];
