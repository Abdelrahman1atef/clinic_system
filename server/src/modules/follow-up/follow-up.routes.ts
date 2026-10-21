import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './follow-up.controller';
import { validateListFollowUps } from './follow-up.validator';

/**
 * Spec §9 rule 19 (v1.15) — `GET /follow-ups`, mounted at `/api/v1/follow-ups`. Read-only, and guarded by its own
 * permission: `follow_ups:read` gives no access to encounters (FR-015).
 */
const followUpRoutes = Router({ caseSensitive: true });
followUpRoutes.use(authenticate);

followUpRoutes.get('/', requirePermission('follow_ups', 'read'), validateListFollowUps, validateRequest, c.list);

export default followUpRoutes;
