import { body, query } from 'express-validator';
import { msg, reasonText, uuidBody, uuidParam } from '../../shared/validation';

export const SESSION_MODES = ['read_only', 'full'] as const;
export const SESSION_STATUSES = ['pending', 'active', 'declined', 'expired', 'ended'] as const;

/** `GET /platform/support-sessions?organization&status&admin`. */
export const validateListSessions = [
  query('organization').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'organization')),
  query('status').optional().isIn([...SESSION_STATUSES]).withMessage(msg('validation.invalid_value', 'status')),
  query('admin').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'admin')),
];

/** `POST /platform/tenants/:id/support-sessions` (P45): minutes 1-60, ticket 1-60 characters, reason 10-500. */
export const validateStartSession = [
  uuidParam('id'),
  uuidBody('user_id'),
  body('mode').isIn([...SESSION_MODES]).withMessage(msg('validation.invalid_value', 'mode')),
  body('ticket_reference').isString().trim().isLength({ min: 1, max: 60 }).withMessage(msg('validation.invalid_value', 'ticket_reference')),
  reasonText('reason', 10, 500),
  body('minutes').isInt({ min: 1, max: 60 }).withMessage(msg('validation.invalid_value', 'minutes')).toInt(),
];

export const validateSessionId = [uuidParam('id')];

/** `POST /auth/support-session`: the one-time code from the console's fragment. */
export const validateExchange = [body('code').isString().isLength({ min: 20, max: 100 }).withMessage(msg('validation.invalid_value', 'code'))];
