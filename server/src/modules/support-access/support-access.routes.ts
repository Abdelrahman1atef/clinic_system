import { Router } from 'express';
import * as controller from './support-access.controller';
import { validateSessionAction, validateSetting } from './support-access.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/support-access (028 US8, MVP v1.23 section 25 P46, P51): the Owner's page. Support-session tokens are
 * refused here by the deny list - nobody approves their own access.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('support_access', 'read'), controller.get);
router.put('/', requirePermission('support_access', 'manage'), validateSetting, validateRequest, controller.setSetting);
router.post('/sessions/:id/approve', requirePermission('support_access', 'manage'), validateSessionAction, validateRequest, controller.approve);
router.post('/sessions/:id/decline', requirePermission('support_access', 'manage'), validateSessionAction, validateRequest, controller.decline);
router.post('/sessions/:id/end', requirePermission('support_access', 'manage'), validateSessionAction, validateRequest, controller.end);

export default router;
