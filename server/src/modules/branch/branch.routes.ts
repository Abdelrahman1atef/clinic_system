import { Router } from 'express';
import { createBranch, getBranches, getBranch, updateBranch, deleteBranch } from './branch.controller';
import { authenticate } from '../../middleware/auth.middleware';

const router = Router();

router.use(authenticate);

router.post('/', createBranch);
router.get('/', getBranches);
router.get('/:id', getBranch);
router.put('/:id', updateBranch);
router.delete('/:id', deleteBranch);

export default router;
