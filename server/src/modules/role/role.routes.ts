import { Router } from 'express';
import { createRole, getRoles, updateRole, deleteRole } from './role.controller';
import { validateRoleId, validateCreateRole, validateUpdateRole } from './role.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post('/', validateCreateRole, validateRequest, createRole);
router.get('/', getRoles);
router.put('/:id', validateUpdateRole, validateRequest, updateRole);
router.delete('/:id', validateRoleId, validateRequest, deleteRole);

export default router;
