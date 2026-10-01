import { Router } from 'express';
import { createUser, getUsers, getUser, updateUser, deleteUser, assignRoles, getMyAlerts, getMyPreferences, updateMyPreferences } from './user.controller';
import { validateUserId, validateCreateUser, validateUpdateUser, validateAssignRoles, validatePreferences } from './user.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

// MVP v1.6 §6 rule 9 / §20 note: self-service, no role grant — registered before `/:id` so `me` is never an id.
router.get('/me/preferences', getMyPreferences);
router.patch('/me/preferences', validatePreferences, validateRequest, updateMyPreferences);
// 021 US17 (MVP v1.16 §6 rule 12): the top bar's alerts — self-service; each source filters by the caller's grants.
router.get('/me/alerts', getMyAlerts);

router.post('/', requirePermission('users', 'write'), validateCreateUser, validateRequest, createUser);
router.get('/', requirePermission('users', 'read'), getUsers);
router.get('/:id', requirePermission('users', 'read'), validateUserId, validateRequest, getUser);
router.put('/:id', requirePermission('users', 'write'), validateUpdateUser, validateRequest, updateUser);
router.delete('/:id', requirePermission('users', 'write'), validateUserId, validateRequest, deleteUser);
router.put('/:id/roles', requirePermission('users', 'write'), validateAssignRoles, validateRequest, assignRoles);

export default router;
