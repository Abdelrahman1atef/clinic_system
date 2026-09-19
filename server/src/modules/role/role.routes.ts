import { Router } from 'express';
import { createRole, getRoles, updateRole, deleteRole } from './role.controller';
import { authenticate } from '../../middleware/auth.middleware';

const router = Router();

router.use(authenticate);

router.post('/', createRole);
router.get('/', getRoles);
router.put('/:id', updateRole);
router.delete('/:id', deleteRole);

export default router;
