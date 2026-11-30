import { Router } from 'express';
import {
  createUser, getUsers, getUser, updateUser, deleteUser, assignRoles, getMyAlerts, getMyPreferences, updateMyPreferences, uploadAvatar, uploadMyAvatar,
  getAvatar, inviteUser, resendInvitation, acceptInvitation, invitationInfo, changeMySignInEmail,
  getMyDocumentAssets, uploadMyDocumentAsset, removeMyDocumentAsset,
} from './user.controller';
import {
  validateUserId, validateCreateUser, validateUpdateUser, validateAssignRoles, validatePreferences, validateAvatarUpload, validateMyAvatarUpload,
  validateInvite, validateResendInvitation, validateAcceptInvitation, validateInvitationToken, validateSignInEmail,
} from './user.validator';
import { publicAddressLimit } from '../../middleware/public.middleware';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { uploadImage } from '../../shared/images';

const router = Router({ caseSensitive: true });

router.use(authenticate);

// MVP v1.6 §6 rule 9 / §20 note: self-service, no role grant — registered before `/:id` so `me` is never an id.
router.get('/me/preferences', getMyPreferences);
router.patch('/me/preferences', validatePreferences, validateRequest, updateMyPreferences);
router.get('/me/document-assets', getMyDocumentAssets);
router.put('/me/document-assets/:kind', uploadImage, uploadMyDocumentAsset);
router.delete('/me/document-assets/:kind', removeMyDocumentAsset);
// 021 US17 (MVP v1.16 §6 rule 12): the top bar's alerts — self-service; each source filters by the caller's grants.
router.get('/me/alerts', getMyAlerts);
// 021 US18 (MVP v1.16 §6 rule 13): the user's own photo — self-service, audited by the service.
router.post('/me/avatar', uploadImage, validateMyAvatarUpload, validateRequest, uploadMyAvatar);
// 035 (MVP v1.31 §6 rule 33): the person's own sign-in e-mail — self-service with the current password, audited by the service.
router.put('/me/sign-in-email', validateSignInEmail, validateRequest, changeMySignInEmail);

router.post('/', requirePermission('users', 'write'), validateCreateUser, validateRequest, createUser);
// 031 (MVP v1.26 §6 rule 25, §20 v1.26 note): invite by e-mail and send the link again — Users Write; audited by the service.
router.post('/invitations', requirePermission('users', 'write'), validateInvite, validateRequest, inviteUser);
router.post('/:id/invitation', requirePermission('users', 'write'), validateResendInvitation, validateRequest, resendInvitation);
router.get('/', requirePermission('users', 'read'), getUsers);
router.get('/:id', requirePermission('users', 'read'), validateUserId, validateRequest, getUser);
router.put('/:id', requirePermission('users', 'write'), validateUpdateUser, validateRequest, updateUser);
router.delete('/:id', requirePermission('users', 'write'), validateUserId, validateRequest, deleteUser);
router.put('/:id/roles', requirePermission('users', 'write'), validateAssignRoles, validateRequest, assignRoles);
// 021 US18 (MVP v1.16 §6 rule 13, §20 v1.16 note): a staff photo — Users Write uploads, any signed-in member reads.
router.post('/:id/avatar', requirePermission('users', 'write'), uploadImage, validateAvatarUpload, validateRequest, uploadAvatar);
router.get('/:id/avatar', validateUserId, validateRequest, getAvatar);

/**
 * 031: accepting an invitation, on the public router (`/api/public/invitations/accept`) — the link's token is the proof
 * (no bot check); the address limit slows guessing.
 */
export const invitationAcceptRoutes = Router({ caseSensitive: true });
invitationAcceptRoutes.post('/invitations/accept', publicAddressLimit, validateAcceptInvitation, validateRequest, acceptInvitation);
// 035 (§6 rule 32): which form the invitation page shows (nothing is spent) — under the same address limit.
invitationAcceptRoutes.get('/invitations', publicAddressLimit, validateInvitationToken, validateRequest, invitationInfo);

export default router;
