import { Router } from 'express';
import * as controller from './platform-admin.controller';
import { validateAdminId, validateInviteAdmin, validateUpdateAdmin } from './platform-admin.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticatePlatform, requirePlatformPermission('admins:manage'));

router.get('/', controller.listAdmins);
router.post('/', requireStepUp, validateInviteAdmin, validateRequest, controller.inviteAdmin);
router.patch('/:id', requireStepUp, validateUpdateAdmin, validateRequest, controller.updateAdmin);
router.post('/:id/reset-factor', requireStepUp, validateAdminId, validateRequest, controller.resetFactor);

export default router;
