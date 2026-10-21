import { Router } from 'express';
import * as controller from './support-session.controller';
import { validateListSessions, validateSessionId, validateStartSession } from './support-session.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/**
 * 028 US8 (MVP v1.23 section 25 P45-P52): the console's side of support sessions. Starting needs `support:read_only` (a full
 * session is checked against `support:full` in the service, because the mode is in the body) and a fresh code; opening and
 * ending are the session's own operator (an end is also open to a platform owner).
 */
const router = Router({ caseSensitive: true });

router.get('/support-sessions', authenticatePlatform, requirePlatformPermission('support:read_only'), validateListSessions, validateRequest, controller.list);
router.post('/tenants/:id/support-sessions', authenticatePlatform, requirePlatformPermission('support:read_only'), requireStepUp, validateStartSession, validateRequest, controller.start);
router.post('/support-sessions/:id/open', authenticatePlatform, requirePlatformPermission('support:read_only'), validateSessionId, validateRequest, controller.open);
router.post('/support-sessions/:id/end', authenticatePlatform, requirePlatformPermission('support:read_only'), validateSessionId, validateRequest, controller.end);

export default router;
