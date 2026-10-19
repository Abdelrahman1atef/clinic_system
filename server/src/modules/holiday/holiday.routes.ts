import { Router } from 'express';
import { createHoliday, createHolidayRange, copyHolidays, listHolidays, deleteHoliday } from './holiday.controller';
import { validateCopyHolidays, validateCreateHoliday, validateHolidayId, validateHolidayRange, validateListHolidays } from './holiday.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/holidays (spec §5: DELETE /holidays/:id). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.delete('/:id', requirePermission('branches', 'write'), validateHolidayId, validateRequest, deleteHoliday);

/** Mounted at /api/v1/branches/:branchId/holidays (spec §5: POST/GET). */
export const branchHolidayRoutes = Router({ mergeParams: true, caseSensitive: true });
branchHolidayRoutes.use(authenticate);
branchHolidayRoutes.post('/', requirePermission('branches', 'write'), validateCreateHoliday, validateRequest, createHoliday);
branchHolidayRoutes.post('/range', requirePermission('branches', 'write'), validateHolidayRange, validateRequest, createHolidayRange);
branchHolidayRoutes.post('/copy', requirePermission('branches', 'write'), validateCopyHolidays, validateRequest, copyHolidays);
branchHolidayRoutes.get('/', requirePermission('branches', 'read'), validateListHolidays, validateRequest, listHolidays);

export default router;
