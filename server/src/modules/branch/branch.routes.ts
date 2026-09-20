import { Router } from 'express';
import { createBranch, getBranches, getBranch, updateBranch, deleteBranch } from './branch.controller';
import { validateBranchId, validateCreateBranch, validateUpdateBranch } from './branch.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post('/', validateCreateBranch, validateRequest, createBranch);
router.get('/', getBranches);
router.get('/:id', validateBranchId, validateRequest, getBranch);
router.put('/:id', validateUpdateBranch, validateRequest, updateBranch);
router.delete('/:id', validateBranchId, validateRequest, deleteBranch);

export default router;
