import { Router } from 'express';
import * as controller from './warehouse.controller';
import { validateCreateLocation, validateCreateWarehouse, validateLocationId, validateUpdateWarehouse, validateWarehouseId } from './warehouse.validator';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission } from '../../middleware/role.middleware';

/**
 * 079 WP-16 T100-01 (G58, FR-060): the places a branch keeps stock in. Reads need `inventory:read` (or accounting's), writes `inventory:prepare`
 * (or accounting's) - the same either-or #624 gave the stock writes, so a clinic that bought inventory and not bookkeeping can use it.
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);
const read = requireAnyPermission(['accounting', 'read'], ['inventory', 'read']);
const write = requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']);

router.use(authenticate);
router.get('/', read, controller.list);
router.post('/', write, validateCreateWarehouse, invalid, controller.create);
router.patch('/:id', write, validateUpdateWarehouse, invalid, controller.update);
router.post('/:id/default', write, validateWarehouseId, invalid, controller.makeDefault);
router.get('/:id/locations', read, validateWarehouseId, invalid, controller.listLocations);
router.post('/:id/locations', write, validateCreateLocation, invalid, controller.createLocation);
router.post('/locations/:id/default', write, validateLocationId, invalid, controller.makeLocationDefault);

export default router;
