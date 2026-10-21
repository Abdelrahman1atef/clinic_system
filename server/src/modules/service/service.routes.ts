import { Router } from 'express';
import { createService, deleteService, listServices, updateService } from './service.controller';
import { validateCreateService, validateListServices, validateServiceId, validateUpdateService } from './service.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/** The contract names 422 for field errors. */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);

// Spec §9 research R9 (catalogue read) and 022 (MVP v1.17 §12): the price list — Owner and Admin maintain it.
router.get('/', requirePermission('services', 'read'), validateListServices, validate422, listServices);
router.post('/', requirePermission('services', 'write'), validateCreateService, validate422, createService);
router.put('/:id', requirePermission('services', 'write'), validateUpdateService, validate422, updateService);
router.delete('/:id', requirePermission('services', 'write'), validateServiceId, validate422, deleteService);

export default router;
