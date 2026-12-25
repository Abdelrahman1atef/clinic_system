import { Router } from 'express';
import * as controller from './catalog.controller';
import { validateAddBarcode, validateAddUnit, validateConvertUnit, validateCreateCatalogCategory, validateCreateCatalogItem, validateLookupBarcode } from './catalog.validator';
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
// 079 WP-16 T099-02: the barcodes an item is scanned by, and the scan that resolves one back to its item.
router.get('/items/:id/barcodes', read, controller.listItemBarcodes);
router.post('/items/:id/barcodes', write, validateAddBarcode, invalid, controller.addItemBarcode);
// SEC-06: the scanned code rides in the query, not the path - the access log masks only the query (see tests/architecture/token-routes.test.ts).
router.get('/barcodes', read, validateLookupBarcode, invalid, controller.lookupByBarcode);
// 079 WP-16 T099-03: the units an item is bought and consumed in, and the conversion between two of them.
router.get('/items/:id/units', read, controller.listItemUnits);
router.post('/items/:id/units', write, validateAddUnit, invalid, controller.addItemUnit);
router.get('/units/convert', read, validateConvertUnit, invalid, controller.convertUnits);

export default router;
