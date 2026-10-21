import { Router } from 'express';
import * as controller from './tenant-domain.controller';
import { validateAddDomain, validateDomainId } from './tenant-domain.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/domains (034, MVP v1.30 §25 L17, §20 Domains *Read* — Owner, Admin; *Write* — Owner). Adding a
 * host also needs the `org.custom_domains` module (checked by the service). Changes are recorded by the service.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('domains', 'read'), controller.list);
router.post('/', requirePermission('domains', 'write'), validateAddDomain, validateRequest, controller.add);
router.post('/:id/verify', requirePermission('domains', 'write'), validateDomainId, validateRequest, controller.verify);
router.delete('/:id', requirePermission('domains', 'write'), validateDomainId, validateRequest, controller.remove);

export default router;
