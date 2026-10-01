import { Request, Response } from 'express';
import * as userService from './user.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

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
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

/** MVP v1.6 §6 rule 9 — self-service: always the caller's own preferences. */
export const getMyPreferences = async (req: Request, res: Response) => {
  const preferences = await userService.getPreferences(selfOf(req));
  return successResponse(res, preferences);
};

/** 021 US17 (MVP v1.16 §6 rule 12) — self-service: always the caller's own alerts, derived on every read. */
export const getMyAlerts = async (req: Request, res: Response) => {
  const alerts = await userService.alertsFor(selfOf(req));
  return successResponse(res, alerts);
};

export const updateMyPreferences = async (req: Request, res: Response) => {
  const preferences = await userService.updatePreferences(selfOf(req), req.body as Record<string, unknown>, requestContext(req));
  return successResponse(res, preferences);
};
