import { Router } from 'express';
import {
  createUser, getUsers, getUser, updateUser, deleteUser, assignRoles, getMyAlerts, getMyPreferences, updateMyPreferences, uploadAvatar, uploadMyAvatar,
  getAvatar,
} from './user.controller';
import {
  validateUserId, validateCreateUser, validateUpdateUser, validateAssignRoles, validatePreferences, validateAvatarUpload, validateMyAvatarUpload,
} from './user.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { uploadImage } from '../../shared/images';

const router = Router();

router.use(authenticate);

// MVP v1.6 §6 rule 9 / §20 note: self-service, no role grant — registered before `/:id` so `me` is never an id.
router.get('/me/preferences', getMyPreferences);
router.patch('/me/preferences', validatePreferences, validateRequest, updateMyPreferences);
// 021 US17 (MVP v1.16 §6 rule 12): the top bar's alerts — self-service; each source filters by the caller's grants.
router.get('/me/alerts', getMyAlerts);
// 021 US18 (MVP v1.16 §6 rule 13): the user's own photo — self-service, audited by the service.
router.post('/me/avatar', uploadImage, validateMyAvatarUpload, validateRequest, uploadMyAvatar);

router.post('/', requirePermission('users', 'write'), validateCreateUser, validateRequest, createUser);
router.get('/', requirePermission('users', 'read'), getUsers);
router.get('/:id', requirePermission('users', 'read'), validateUserId, validateRequest, getUser);
router.put('/:id', requirePermission('users', 'write'), validateUpdateUser, validateRequest, updateUser);
router.delete('/:id', requirePermission('users', 'write'), validateUserId, validateRequest, deleteUser);
router.put('/:id/roles', requirePermission('users', 'write'), validateAssignRoles, validateRequest, assignRoles);
// 021 US18 (MVP v1.16 §6 rule 13, §20 v1.16 note): a staff photo — Users Write uploads, any signed-in member reads.
router.post('/:id/avatar', requirePermission('users', 'write'), uploadImage, validateAvatarUpload, validateRequest, uploadAvatar);
router.get('/:id/avatar', validateUserId, validateRequest, getAvatar);

export default router;
