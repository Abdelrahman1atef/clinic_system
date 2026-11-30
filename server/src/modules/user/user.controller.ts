import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as userService from './user.service';
import { successResponse, createdResponse, fileResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { IMAGE_CACHE_CONTROL } from '../../shared/images';
import { sendSignInResult } from '../../shared/session-response';
import { badRequest } from '../../shared/errors';
import * as providerAssets from './provider-assets.service';

const actorOf = (req: Request) => {
  const { id, organization_id } = currentUser(req);
  return { id, organization_id };
};

export const createUser = async (req: Request, res: Response) => {
  const user = await userService.createUser(req.body, actorOf(req), metaOf(req));
  return createdResponse(res, user, 'messages.user_created');
};

// ---- 031 staff invitations (MVP v1.26 §6 rule 25) -------------------------------------------------------------

const inviteActorOf = (req: Request) => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};
const metaOf = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

export const getMyDocumentAssets = async (req: Request, res: Response) =>
  successResponse(res, await providerAssets.getAvailability(inviteActorOf(req)));

export const uploadMyDocumentAsset = async (req: Request, res: Response) => {
  if (!req.file) throw badRequest('errors.validation_error');
  return successResponse(res, await providerAssets.setAsset(inviteActorOf(req), req.params.kind as string, req.file.buffer));
};

export const removeMyDocumentAsset = async (req: Request, res: Response) =>
  successResponse(res, await providerAssets.setAsset(inviteActorOf(req), req.params.kind as string, null));

export const inviteUser = async (req: Request, res: Response) =>
  createdResponse(res, await userService.inviteUser(req.body, inviteActorOf(req), metaOf(req)), 'messages.user_invited');

export const resendInvitation = async (req: Request, res: Response) =>
  successResponse(res, await userService.resendInvitation(req.params.id as string, inviteActorOf(req), metaOf(req)), 'messages.invitation_sent');

/** Public (`/api/public/invitations/accept`): the session goes to the cookie, or the factor challenge comes back as is. */
export const acceptInvitation = async (req: Request, res: Response) => {
  const result = await userService.acceptInvitation(String(req.body.token), String(req.body.password), { user_agent: userAgent(req), ip_address: clientIp(req) }, metaOf(req));
  return sendSignInResult(res, result);
};

/** Public (`GET /api/public/invitations?token=`, 035): which form the invitation page shows. */
export const invitationInfo = async (req: Request, res: Response) => successResponse(res, await userService.invitationInfo(String(req.query.token)));

/** `PUT /users/me/sign-in-email` (035, §6 rule 33): the person's own sign-in e-mail, with the current password. */
export const changeMySignInEmail = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const result = await userService.changeSignInEmail(user, String(req.body.email), String(req.body.current_password), metaOf(req));
  return successResponse(res, result, 'messages.sign_in_email_changed');
};

export const getUsers = async (req: Request, res: Response) => {
  const users = await userService.listUsers(currentUser(req).organization_id);
  return successResponse(res, users);
};

export const getUser = async (req: Request, res: Response) => {
  const user = await userService.getUser(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, user);
};

export const updateUser = async (req: Request, res: Response) => {
  const user = await userService.updateUser(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, user, 'messages.user_updated');
};

export const deleteUser = async (req: Request, res: Response) => {
  const user = await userService.deleteUser(req.params.id as string, actorOf(req));
  return successResponse(res, user, 'messages.user_deleted');
};

export const assignRoles = async (req: Request, res: Response) => {
  const user = await userService.assignRoles(req.params.id as string, req.body.role_ids as string[], actorOf(req));
  return successResponse(res, user, 'messages.user_roles_updated');
};

const selfOf = (req: Request) => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestContext = (req: Request) => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

/** MVP v1.6 §6 rule 9 — self-service: always the caller's own preferences. */
export const getMyPreferences = async (req: Request, res: Response) => {
  const preferences = await userService.getPreferences(selfOf(req));
  return successResponse(res, preferences);
};

/** 021 US17 (MVP v1.16 §6 rule 12) — self-service: always the caller's own alerts, derived on every read. */
export const getMyAlerts = async (req: Request, res: Response) => {
  const language = (req as Request & { language?: string }).language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  const alerts = await userService.alertsFor(selfOf(req), language);
  return successResponse(res, alerts);
};

export const updateMyPreferences = async (req: Request, res: Response) => {
  const preferences = await userService.updatePreferences(selfOf(req), req.body as Record<string, unknown>, requestContext(req));
  return successResponse(res, preferences);
};

// ---- 021 US18 staff photo (MVP v1.16 §6 rule 13) ----------------------------------------------------------------

const uploadedFile = (req: Request) => req.file as unknown as { buffer: Buffer };

/** Users Write: replaces any user's photo of the organisation. */
export const uploadAvatar = async (req: Request, res: Response) =>
  successResponse(res, await userService.uploadAvatar(req.params.id as string, uploadedFile(req), actorOf(req)), 'messages.user_avatar_updated');

/** Self-service: always the caller's own photo. */
export const uploadMyAvatar = async (req: Request, res: Response) =>
  successResponse(res, await userService.uploadMyAvatar(selfOf(req), uploadedFile(req), requestContext(req)), 'messages.user_avatar_updated');

/** Any signed-in member of the organisation: the photo shown on cards (404 while there is none). */
export const getAvatar = async (req: Request, res: Response) => {
  const image = await userService.openAvatar(req.params.id as string, currentUser(req).organization_id);
  return fileResponse(res, { ...image, inline: true, cacheControl: IMAGE_CACHE_CONTROL });
};
