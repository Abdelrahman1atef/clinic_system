import { Router } from 'express';
import * as controller from './platform-lifecycle.controller';
import { validateCancel, validateDisableDomain, validateDrill, validateExport, validateSchedule, validateTenantId } from './platform-lifecycle.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';

/**
 * 034 (MVP v1.30 §25 part 4, contracts/api.md *Platform API*): a clinic's data lifecycle from the console, and the
 * restore drills. Every write needs step-up; every route is in tests/platform/routes.fixture.ts and the audit registry.
 */
const router = Router({ caseSensitive: true });

router.get('/tenants/:id/data', authenticatePlatform, requirePlatformPermission('tenants:read'), validateTenantId, validateRequest, controller.data);
router.post('/tenants/:id/exports', authenticatePlatform, requirePlatformPermission('tenants:data_export'), requireStepUp, validateExport, validateRequest, controller.requestExport);
router.post('/tenants/:id/deletion', authenticatePlatform, requirePlatformPermission('tenants:delete'), requireStepUp, validateSchedule, validateRequest, controller.scheduleDeletion);
router.delete('/tenants/:id/deletion', authenticatePlatform, requirePlatformPermission('tenants:delete'), requireStepUp, validateCancel, validateRequest, controller.cancelDeletion);
router.post('/tenants/:id/domains/:domainId/disable', authenticatePlatform, requirePlatformPermission('tenants:domains'), requireStepUp, validateDisableDomain, validateRequest, controller.disableDomain);
router.get('/restore-drills', authenticatePlatform, requirePlatformPermission('health:read'), controller.drills);
router.post('/restore-drills', authenticatePlatform, requirePlatformPermission('health:drill'), requireStepUp, validateDrill, validateRequest, controller.recordDrill);

export default router;
