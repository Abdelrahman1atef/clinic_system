import { Router } from 'express';
import * as controller from './onboarding.controller';
import { validateHide } from './onboarding.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** 031 (MVP v1.26 §26 G22; §20 v1.26 note): the onboarding checklist — Organization Read (Owner, Admin). */
const router = Router({ caseSensitive: true });

router.use(authenticate);

router.get('/', requirePermission('organization', 'read'), controller.checklist);
router.post('/hide', requirePermission('organization', 'read'), validateHide, validateRequest, controller.hide);

export default router;
