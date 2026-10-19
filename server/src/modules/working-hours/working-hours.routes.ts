import { Router } from 'express';
import { createWorkingHours, listWorkingHours, updateWorkingHours, deleteWorkingHours, copyWorkingHours } from './working-hours.controller';
import { validateCopyWorkingHours, validateCreateWorkingHours, validateUpdateWorkingHours, validateWorkingHoursId } from './working-hours.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { uuidParam } from '../../shared/validation';

/** Mounted at /api/v1/working-hours (spec §5: PUT /working-hours/:id; DELETE is a documented extension). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateWorkingHours, validateRequest, updateWorkingHours);
router.delete('/:id', requirePermission('branches', 'write'), validateWorkingHoursId, validateRequest, deleteWorkingHours);

/** Mounted at /api/v1/branches/:branchId/working-hours (spec §5: POST/GET). */
export const branchWorkingHoursRoutes = Router({ mergeParams: true, caseSensitive: true });
branchWorkingHoursRoutes.use(authenticate);
branchWorkingHoursRoutes.post('/', requirePermission('branches', 'write'), validateCreateWorkingHours, validateRequest, createWorkingHours);
branchWorkingHoursRoutes.post('/copy', requirePermission('branches', 'write'), validateCopyWorkingHours, validateRequest, copyWorkingHours);
branchWorkingHoursRoutes.get('/', requirePermission('branches', 'read'), uuidParam('branchId'), validateRequest, listWorkingHours);

export default router;
