import { Router } from 'express';
import * as controller from './specialty.controller';
import {
  validateChangeStatus, validateCreateRegion, validateCreateSpecialty, validateSetSpecialties, validateSpecialtyId, validateUpdateRegion, validateUpdateSpecialty,
} from './specialty.validator';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { authenticate } from '../../middleware/auth.middleware';

/**
 * 028 US11 (contracts/platform-api.md *Registry*, *Specialties of a tenant*): mounted by the platform router. Reads need
 * `registry:read`, writes `registry:write` (platform owners); a clinic's own set is `tenants:specialties`. Validation
 * answers 422 as the contract names.
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);

router.get('/body-regions', authenticatePlatform, requirePlatformPermission('registry:read'), controller.listRegions);
router.post('/body-regions', authenticatePlatform, requirePlatformPermission('registry:write'), validateCreateRegion, invalid, controller.createRegion);
router.patch('/body-regions/:id', authenticatePlatform, requirePlatformPermission('registry:write'), validateUpdateRegion, invalid, controller.updateRegion);

router.get('/specialties', authenticatePlatform, requirePlatformPermission('registry:read'), controller.listSpecialties);
router.post('/specialties', authenticatePlatform, requirePlatformPermission('registry:write'), validateCreateSpecialty, invalid, controller.createSpecialty);
router.get('/specialties/:id/status-history', authenticatePlatform, requirePlatformPermission('registry:read'), validateSpecialtyId, invalid, controller.statusHistory);
router.patch('/specialties/:id', authenticatePlatform, requirePlatformPermission('registry:write'), validateUpdateSpecialty, invalid, controller.updateSpecialty);
router.post('/specialties/:id/status', authenticatePlatform, requirePlatformPermission('registry:write'), validateChangeStatus, invalid, controller.changeStatus);

router.put('/tenants/:id/specialties', authenticatePlatform, requirePlatformPermission('tenants:specialties'), validateSetSpecialties, invalid, controller.setForOrganization);

export default router;

/** Mounted at /api/v1/specialties (clinic app): the signed-in clinic's own specialties. */
export const clinicSpecialtyRoutes = Router({ caseSensitive: true });
clinicSpecialtyRoutes.use(authenticate);
clinicSpecialtyRoutes.get('/mine', controller.mine);
