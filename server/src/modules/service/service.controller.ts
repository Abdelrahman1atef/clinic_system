import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as serviceService from './service.service';
import * as copyService from './service.copy';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const listServices = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { status?: 'active' | 'inactive'; include_inactive?: boolean; category_id?: string; q?: string };
  const user = currentUser(req);
  return successResponse(res, await serviceService.listServices(q, { branch_id: user.branch_id, organization_id: user.organization_id }));
};

export const createService = async (req: Request, res: Response) => {
  const user = currentUser(req);
  return createdResponse(res, await serviceService.createService(req.body, { branch_id: user.branch_id, organization_id: user.organization_id }), 'messages.service_saved');
};

export const updateService = async (req: Request, res: Response) =>
  successResponse(res, await serviceService.updateService(req.params.id as string, req.body, currentUser(req).organization_id), 'messages.service_saved');

export const deleteService = async (req: Request, res: Response) =>
  successResponse(res, await serviceService.deactivateService(req.params.id as string, currentUser(req).organization_id), 'messages.service_deactivated');

export const copyFromBranch = async (req: Request, res: Response) => {
  const user = currentUser(req);
  return createdResponse(
    res,
    await copyService.copyFromBranch(String(req.body.from_branch_id), { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id }, { ip_address: clientIp(req), user_agent: userAgent(req) }),
    'messages.service_saved'
  );
};
