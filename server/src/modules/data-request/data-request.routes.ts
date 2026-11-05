import { Router } from 'express';
import * as controller from './data-request.controller';
import { validateCreate, validateExtend, validateId, validateList, validateUpdate } from './data-request.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/data-requests (034, MVP v1.30 §25 L11, §20 Data Requests *Read / Write* — Owner, Admin). The
 * register is a legal duty, so its writes stay open while the clinic is suspended or cancelled (config/tenant-status.ts);
 * writes are recorded by the service.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('data_requests', 'read'), validateList, validateRequest, controller.list);
router.post('/', requirePermission('data_requests', 'write'), validateCreate, validateRequest, controller.create);
router.get('/:id', requirePermission('data_requests', 'read'), validateId, validateRequest, controller.get);
router.patch('/:id', requirePermission('data_requests', 'write'), validateUpdate, validateRequest, controller.update);
router.get('/:id/record', requirePermission('data_requests', 'write'), validateId, validateRequest, controller.record);
router.post('/:id/extend', requirePermission('data_requests', 'write'), validateExtend, validateRequest, controller.extend);

export default router;
