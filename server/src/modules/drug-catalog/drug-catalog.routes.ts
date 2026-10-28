import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './drug-catalog.controller';
import * as v from './drug-catalog.validator';
// 053 (§28 RX13): the dental starter list registers itself with the specialty seeders when the routes load.
import './drug-catalog.seed';

/**
 * 053 (MVP v1.51 §28.3) — mounted in `app.ts` at `/drug-catalog`: the prescriber's search and most-used list (Prescriptions
 * Write or Drug Catalog Write), the administration list and its writes (Drug Catalog Write). Never a DELETE (RX13).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

router.get('/', requireAnyPermission(['prescriptions', 'write'], ['drug_catalog', 'write']), v.validateSearch, validateRequest, c.search);
router.post('/', requirePermission('drug_catalog', 'write'), v.validateCreate, validateRequest, c.create);
router.put('/:id', requirePermission('drug_catalog', 'write'), v.validateUpdate, validateRequest, c.update);
router.post('/:id/activate', requirePermission('drug_catalog', 'write'), v.validateId, validateRequest, c.activate);
router.post('/:id/deactivate', requirePermission('drug_catalog', 'write'), v.validateId, validateRequest, c.deactivate);

export default router;
