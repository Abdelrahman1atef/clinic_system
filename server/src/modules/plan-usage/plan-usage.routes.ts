import { Router } from 'express';
import * as controller from './plan-usage.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';

/** Mounted at /api/v1/plan (028 US4, FR-022): the clinic's plan, modules, limits and their use. */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('plan', 'read'), controller.get);

export default router;
