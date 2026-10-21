import { Router } from 'express';
import * as controller from './tenant-address.controller';
import { validateAddress } from './tenant-address.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/organization/address (034, MVP v1.30 §25 L12, §20 Domains *Read* — Owner, Admin; *Write* — Owner).
 * The change is recorded by the service (before and after).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('domains', 'read'), controller.get);
router.put('/', requirePermission('domains', 'write'), validateAddress, validateRequest, controller.change);

export default router;
