import { Router } from 'express';
import * as controller from './tenant-deletion.controller';
import { validateConfirm } from './tenant-deletion.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/tenant-deletion (034, MVP v1.30 §25 L6–L7, §20 Tenant Data *Delete confirm* — Owner only). Only a
 * cancelled clinic has a deletion, so confirm and withdraw stay open while it is read-only (config/tenant-status.ts);
 * writes are recorded by the deletion service.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('tenant_data', 'delete_confirm'), controller.get);
router.post('/confirm', requirePermission('tenant_data', 'delete_confirm'), validateConfirm, validateRequest, controller.confirm);
router.post('/withdraw', requirePermission('tenant_data', 'delete_confirm'), controller.withdraw);

export default router;
