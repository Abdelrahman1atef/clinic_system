import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as userService from './user.service';
import { successResponse, createdResponse, fileResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { IMAGE_CACHE_CONTROL } from '../../shared/images';

const actorOf = (req: Request) => {
  const { id, organization_id } = currentUser(req);
  return { id, organization_id };
};

export const createUser = async (req: Request, res: Response) => {
  const user = await userService.createUser(req.body, actorOf(req));
  return createdResponse(res, user, 'messages.user_created');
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
