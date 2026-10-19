import { Router } from 'express';
import { listProviders, getSchedule, setSchedule } from './provider.controller';
import { validateGetSchedule, validateListProviders, validateSetSchedule } from './provider.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

// Spec §6 endpoints. Reading providers/schedules is part of booking (appointments:read); writing a
// schedule is an admin task (users:write) or the provider's own — enforced in the service.
router.get('/', requirePermission('appointments', 'read'), validateListProviders, validateRequest, listProviders);
router.get('/:id/schedule', requirePermission('appointments', 'read'), validateGetSchedule, validateRequest, getSchedule);
router.put('/:id/schedule', requirePermission('appointments', 'read'), validateSetSchedule, validateRequest, setSchedule);

export default router;
