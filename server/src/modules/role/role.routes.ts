import { Router } from 'express';
import { createRole, getRoles, getRole, updateRole, deleteRole, setRolePermissions } from './role.controller';
import { validateRoleId, validateCreateRole, validateUpdateRole, validateSetPermissions } from './role.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

router.post('/', requirePermission('roles', 'write'), validateCreateRole, validateRequest, createRole);
router.get('/', requirePermission('roles', 'read'), getRoles);
router.get('/:id', requirePermission('roles', 'read'), validateRoleId, validateRequest, getRole);
router.put('/:id', requirePermission('roles', 'write'), validateUpdateRole, validateRequest, updateRole);
router.delete('/:id', requirePermission('roles', 'write'), validateRoleId, validateRequest, deleteRole);
router.put('/:id/permissions', requirePermission('roles', 'write'), validateSetPermissions, validateRequest, setRolePermissions);

export default router;
