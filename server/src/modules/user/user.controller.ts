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
