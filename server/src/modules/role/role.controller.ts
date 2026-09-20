import { Request, Response } from 'express';
import * as roleService from './role.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createRole = async (req: Request, res: Response) => {
  const role = await roleService.createRole(req.body);
  return createdResponse(res, role, 'messages.role_created');
};

export const getRoles = async (req: Request, res: Response) => {
  const roles = await roleService.listRoles(currentUser(req).organization_id);
  return successResponse(res, roles);
};

export const updateRole = async (req: Request, res: Response) => {
  const role = await roleService.updateRole(req.params.id as string, req.body);
  return successResponse(res, role, 'messages.role_updated');
};

export const deleteRole = async (req: Request, res: Response) => {
  const role = await roleService.deleteRole(req.params.id as string);
  return successResponse(res, role, 'messages.role_deleted');
};
