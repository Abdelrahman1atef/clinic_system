import { readClinicContent } from '../../middleware/role.middleware';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './prescription-set.controller';
import * as v from './prescription-set.validator';
// 053 phase 1b (§28 RX18): the dental starter sets register themselves with the specialty seeders when the routes load.
import './prescription-set.seed';

/**
 * 053 phase 1b (MVP v1.51 §28.3) — mounted in `app.ts` at `/prescription-sets`: the visit's chips and the set writes (Prescriptions
 * Write for personal sets, Drug Catalog Write for the clinic's — the service tells them apart), and the administration list
 * (Drug Catalog Write). `/manage` is matched before `/:id`.
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

const writers = requireAnyPermission(['prescriptions', 'write'], ['drug_catalog', 'write']);

router.get('/', writers, v.validateList, validateRequest, c.list);
router.get('/manage', readClinicContent, c.manage);
router.post('/', writers, v.validateCreate, validateRequest, c.create);
router.put('/:id', writers, v.validateUpdate, validateRequest, c.update);
router.delete('/:id', writers, v.validateId, validateRequest, c.remove);

export default router;
