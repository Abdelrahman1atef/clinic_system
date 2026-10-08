import { checkExact, query } from 'express-validator';
import { msg, pagination, uuidParam } from '../../shared/validation';

/**
 * 023 contracts/endpoints.md *Notifications* (self-service). The two writes take no body: any field sent is refused
 * (422 on `body`, `validation.no_body`) rather than silently ignored.
 */

const noBody = () => checkExact([], { locations: ['body'], message: msg('validation.no_body', 'body') });

export const validateListNotifications = [
  // Kept as text (`true` / `false` / `1` / `0`): a value sanitised to `false` would be dropped by matchedData as an empty optional.
  query('unread').optional({ values: 'falsy' }).isBoolean().withMessage(msg('validation.invalid_value', 'unread')),
  ...pagination(),
];

export const validateMarkRead = [uuidParam('id'), noBody()];

export const validateMarkAllRead = [noBody()];
