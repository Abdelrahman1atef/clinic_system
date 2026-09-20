import { Request, Response } from 'express';
import * as userService from './user.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createUser = async (req: Request, res: Response) => {
  const user = await userService.createUser(req.body);
  return createdResponse(res, user, 'messages.user_created');
};

export const getUsers = async (req: Request, res: Response) => {
  const users = await userService.listUsers(currentUser(req).organization_id);
  return successResponse(res, users);
};

export const getUser = async (req: Request, res: Response) => {
  const user = await userService.getUser(req.params.id as string);
  return successResponse(res, user);
};

export const updateUser = async (req: Request, res: Response) => {
  const user = await userService.updateUser(req.params.id as string, req.body);
  return successResponse(res, user, 'messages.user_updated');
};

export const deleteUser = async (req: Request, res: Response) => {
  const user = await userService.deleteUser(req.params.id as string);
  return successResponse(res, user, 'messages.user_deleted');
};
