import { Router } from 'express';
import { createUser, getUsers, getUser, updateUser, deleteUser, assignRoles } from './user.controller';
import { validateUserId, validateCreateUser, validateUpdateUser, validateAssignRoles } from './user.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post('/', requirePermission('users', 'write'), validateCreateUser, validateRequest, createUser);
router.get('/', requirePermission('users', 'read'), getUsers);
router.get('/:id', requirePermission('users', 'read'), validateUserId, validateRequest, getUser);
router.put('/:id', requirePermission('users', 'write'), validateUpdateUser, validateRequest, updateUser);
router.delete('/:id', requirePermission('users', 'write'), validateUserId, validateRequest, deleteUser);
router.put('/:id/roles', requirePermission('users', 'write'), validateAssignRoles, validateRequest, assignRoles);

export default router;
