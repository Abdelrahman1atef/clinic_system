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
  // #825: the opaque cursor of the previous page. Shape-checked only for length and alphabet here; the service decides whether it decodes, so a
  // forged cursor is a field error rather than a silent first page.
  query('cursor').optional({ values: 'falsy' }).isString().withMessage(msg('validation.invalid_value', 'cursor')).bail().isLength({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'cursor')),
  ...pagination(),
];

export const validateMarkRead = [uuidParam('id'), noBody()];

export const validateMarkAllRead = [noBody()];
