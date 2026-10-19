import { Router } from 'express';
import {
  activateCatalogItem, createCatalogItem, deactivateCatalogItem, searchCatalog, updateCatalogItem,
} from './clinical-catalog.controller';
import {
  validateCatalogId, validateCreateCatalogItem, validateSearchCatalog, validateUpdateCatalogItem,
} from './clinical-catalog.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/clinical-catalog (spec §9 v1.10, §20 `clinical_catalog`). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('clinical_catalog', 'read'), validateSearchCatalog, validateRequest, searchCatalog);
router.post('/', requirePermission('clinical_catalog', 'write'), validateCreateCatalogItem, validateRequest, createCatalogItem);
router.put('/:id', requirePermission('clinical_catalog', 'write'), validateUpdateCatalogItem, validateRequest, updateCatalogItem);
router.post('/:id/deactivate', requirePermission('clinical_catalog', 'write'), validateCatalogId, validateRequest, deactivateCatalogItem);
router.post('/:id/activate', requirePermission('clinical_catalog', 'write'), validateCatalogId, validateRequest, activateCatalogItem);

export default router;
