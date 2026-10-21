import { Router } from 'express';
import { createBranch, getBranches, getBranch, updateBranch, deleteBranch } from './branch.controller';
import { validateBranchId, validateCreateBranch, validateUpdateBranch } from './branch.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

router.post('/', requirePermission('branches', 'write'), validateCreateBranch, validateRequest, createBranch);
router.get('/', requirePermission('branches', 'read'), getBranches);
router.get('/:id', requirePermission('branches', 'read'), validateBranchId, validateRequest, getBranch);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateBranch, validateRequest, updateBranch);
router.delete('/:id', requirePermission('branches', 'write'), validateBranchId, validateRequest, deleteBranch);

export default router;
