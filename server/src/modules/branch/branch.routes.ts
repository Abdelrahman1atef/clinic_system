import { Router } from 'express';
import { createBranch, getBranches, getBranch, getBranchEligibility, getBranchSpecialties, setBranchSpecialties, updateBranch, deleteBranch } from './branch.controller';
import { validateBranchId, validateBranchSpecialtyQuery, validateCreateBranch, validateSetBranchSpecialties, validateUpdateBranch } from './branch.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

router.post('/', requirePermission('branches', 'write'), validateCreateBranch, validateRequest, createBranch);
router.get('/', requirePermission('branches', 'read'), getBranches);
// 079 WP-12 T078-01: before `/:id`, or the router would read "eligibility" as a branch id and refuse it as a malformed one.
router.get('/eligibility', requirePermission('branches', 'read'), getBranchEligibility);
// 079 WP-12 T079-01: a branch's specialty set. Three segments would not match `/:id` anyway; the order is the rule here.
router.get('/:branchId/specialties', requirePermission('branches', 'read'), validateBranchSpecialtyQuery, validateRequest, getBranchSpecialties);
router.put('/:branchId/specialties', requirePermission('branches', 'write'), validateSetBranchSpecialties, validateRequest, setBranchSpecialties);
router.get('/:id', requirePermission('branches', 'read'), validateBranchId, validateRequest, getBranch);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateBranch, validateRequest, updateBranch);
router.delete('/:id', requirePermission('branches', 'write'), validateBranchId, validateRequest, deleteBranch);

export default router;
