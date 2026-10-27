import { Router } from 'express';
import { createDisplay, listDisplays, revokeDisplay } from './waiting-display.controller';
import { validateCreateDisplay, validateListDisplays, validateRevokeDisplay } from './waiting-display.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * 044 (MVP v1.42 §8 rule 26; audit TEN-01): the branch's waiting-hall screens — mounted at
 * /api/v1/branches/:branchId/displays. Branches Write (Owner, Admin), like the branch's call mode.
 */
const router = Router({ mergeParams: true, caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('branches', 'write'), validateListDisplays, validateRequest, listDisplays);
router.post('/', requirePermission('branches', 'write'), validateCreateDisplay, validateRequest, createDisplay);
router.delete('/:displayId', requirePermission('branches', 'write'), validateRevokeDisplay, validateRequest, revokeDisplay);

export default router;
