import { Request, Response } from 'express';
import * as permissionService from './permission.service';
import { successResponse } from '../../utils/response';

export const listPermissions = async (_req: Request, res: Response) => {
  return successResponse(res, await permissionService.listCatalogue());
};
