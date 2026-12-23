import { readClinicContent } from '../../middleware/role.middleware';
import { Router } from 'express';
import {
  activateCatalogItem, applyContentUpdate, createCatalogItem, deactivateCatalogItem, keepContentUpdate,
  listContentUpdates, searchCatalog, listPatientOptions, updateCatalogItem,
} from './clinical-catalog.controller';
import {
  validateCatalogId, validateCreateCatalogItem, validatePatientOptions, validateSearchCatalog, validateSeedKey, validateUpdateCatalogItem,
} from './clinical-catalog.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/clinical-catalog (spec §9 v1.10, §20 `clinical_catalog`). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', readClinicContent, validateSearchCatalog, validateRequest, searchCatalog);
// #604: the entries where the product and the clinic both changed the shipped content. Registered before `/:id`.
router.get('/content-updates', requirePermission('clinical_catalog', 'write'), listContentUpdates);
router.post('/content-updates/:seed_key/apply', requirePermission('clinical_catalog', 'write'), validateSeedKey, validateRequest, applyContentUpdate);
router.post('/content-updates/:seed_key/keep', requirePermission('clinical_catalog', 'write'), validateSeedKey, validateRequest, keepContentUpdate);
router.get('/patient-options', requireAnyPermission(['patients', 'create'], ['patients', 'update']), validatePatientOptions, validateRequest, listPatientOptions);
router.post('/', requirePermission('clinical_catalog', 'write'), validateCreateCatalogItem, validateRequest, createCatalogItem);
router.put('/:id', requirePermission('clinical_catalog', 'write'), validateUpdateCatalogItem, validateRequest, updateCatalogItem);
router.post('/:id/deactivate', requirePermission('clinical_catalog', 'write'), validateCatalogId, validateRequest, deactivateCatalogItem);
router.post('/:id/activate', requirePermission('clinical_catalog', 'write'), validateCatalogId, validateRequest, activateCatalogItem);

export default router;
