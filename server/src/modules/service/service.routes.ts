import { Router } from 'express';
import { listServices } from './service.controller';
import { validateListServices } from './service.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();
router.use(authenticate);

// Spec §9 research R9: read-only catalogue behind services:read; write routes belong to 016 (billing).
router.get('/', requirePermission('services', 'read'), validateListServices, validateRequest, listServices);

export default router;
