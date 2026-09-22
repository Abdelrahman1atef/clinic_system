import { Router } from 'express';
import { createHoliday, listHolidays, deleteHoliday } from './holiday.controller';
import { validateCreateHoliday, validateHolidayId, validateListHolidays } from './holiday.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/holidays (spec §5: DELETE /holidays/:id). */
const router = Router();
router.use(authenticate);
router.delete('/:id', requirePermission('branches', 'write'), validateHolidayId, validateRequest, deleteHoliday);

/** Mounted at /api/v1/branches/:branchId/holidays (spec §5: POST/GET). */
export const branchHolidayRoutes = Router({ mergeParams: true });
branchHolidayRoutes.use(authenticate);
branchHolidayRoutes.post('/', requirePermission('branches', 'write'), validateCreateHoliday, validateRequest, createHoliday);
branchHolidayRoutes.get('/', requirePermission('branches', 'read'), validateListHolidays, validateRequest, listHolidays);

export default router;
