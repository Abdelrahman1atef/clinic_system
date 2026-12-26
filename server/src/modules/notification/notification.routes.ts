import { Router } from 'express';
import { listNotifications, listPreferences, markAllRead, markRead, setPreference } from './notification.controller';
import { validateListNotifications, validateMarkAllRead, validateMarkRead, validateSetPreference } from './notification.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
// 023 research R6/R11: registers the appointment and message-failure listeners that create the notifications.
import './notification.listeners';
import './notification.bills';
import './notification.activity';

/**
 * Mounted at /api/v1/notifications (023 US7, MVP v1.18 §13 rule 23, §20 note: self-service — signed in, no grant).
 * Every route reads or changes the caller's own notifications only. 422 for field errors, as the other 023 routes.
 * A read and a read-all are recorded by the notification service (`notification` updates); `notifications` is not a
 * registry resource, so the audit middleware records nothing.
 */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', validateListNotifications, validate422, listNotifications);
router.put('/read-all', validateMarkAllRead, validate422, markAllRead);
// 079 WP-14 T092-03 (NOTIFY-04): the preference surface, self-service like the rest of this module. Before `/:id/read` so a literal path is never
// read as an id.
router.get('/preferences', listPreferences);
router.put('/preferences/:type', validateSetPreference, validate422, setPreference);
router.put('/:id/read', validateMarkRead, validate422, markRead);

export default router;
