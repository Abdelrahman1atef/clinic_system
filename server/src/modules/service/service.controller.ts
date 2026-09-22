import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as serviceService from './service.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const listServices = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { status?: string; q?: string };
  return successResponse(res, await serviceService.listServices(q, { branch_id: currentUser(req).branch_id }));
};
