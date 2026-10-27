import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import * as service from './waiting-display.service';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const metaOf = (req: Request): service.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

export const listDisplays = async (req: Request, res: Response) =>
  successResponse(res, await service.list(req.params.branchId as string, actorOf(req)));

export const createDisplay = async (req: Request, res: Response) =>
  createdResponse(res, await service.create(req.params.branchId as string, String(req.body.name).trim(), actorOf(req), metaOf(req)), 'messages.display_created');

export const revokeDisplay = async (req: Request, res: Response) =>
  successResponse(res, await service.revoke(req.params.branchId as string, req.params.displayId as string, actorOf(req), metaOf(req)), 'messages.display_removed');
