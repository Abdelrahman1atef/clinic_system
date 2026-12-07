import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import * as c from './cash-disbursement.controller';
import { validateApproveDisbursement, validatePrepareDisbursement } from './cash-disbursement.validator';

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('accounting', 'read'), c.list);
router.post('/', requirePermission('accounting', 'prepare'), validatePrepareDisbursement, validateRequestWith(422), c.prepare);
router.post('/:id/approve', requirePermissions(['accounting', 'approve'], ['accounting', 'disburse']),
  validateApproveDisbursement, validateRequestWith(422), c.approve);

export default router;
