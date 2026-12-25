import { Router } from 'express';
import * as controller from './catalog.controller';
import { validateCreateCatalogCategory, validateCreateCatalogItem } from './catalog.validator';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission } from '../../middleware/role.middleware';

/**
 * 079 WP-16 T099-01: the clinic's item catalogue. Reads need `inventory:read` (or accounting's), writes `inventory:prepare` (or accounting's) - the same
 * either-or #624 gave the stock writes, so a clinic that bought inventory and not bookkeeping can use it.
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);
const read = requireAnyPermission(['accounting', 'read'], ['inventory', 'read']);
const write = requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']);

router.use(authenticate);
router.get('/items', read, controller.list);
router.post('/items', write, validateCreateCatalogItem, invalid, controller.create);
router.get('/categories', read, controller.listCategories);
router.post('/categories', write, validateCreateCatalogCategory, invalid, controller.createCategory);

export default router;
