import { Router } from 'express';
import { createBranch, getBranches, getBranch, getBranchEligibility, updateBranch, deleteBranch } from './branch.controller';
import { validateBranchId, validateCreateBranch, validateUpdateBranch } from './branch.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

router.post('/', requirePermission('branches', 'write'), validateCreateBranch, validateRequest, createBranch);
router.get('/', requirePermission('branches', 'read'), getBranches);
// 079 WP-12 T078-01: before `/:id`, or the router would read "eligibility" as a branch id and refuse it as a malformed one.
router.get('/eligibility', requirePermission('branches', 'read'), getBranchEligibility);
router.get('/:id', requirePermission('branches', 'read'), validateBranchId, validateRequest, getBranch);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateBranch, validateRequest, updateBranch);
router.delete('/:id', requirePermission('branches', 'write'), validateBranchId, validateRequest, deleteBranch);

export default router;
