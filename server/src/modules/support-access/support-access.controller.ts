import type { Request, Response } from 'express';
import * as service from './support-access.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request) => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id };
};

/** `GET /support-access` (Support Access Read - Owner). */
export const get = async (req: Request, res: Response) => successResponse(res, await service.get(currentUser(req).organization_id));

/** `PUT /support-access` (Support Access Manage - Owner). */
export const setSetting = async (req: Request, res: Response) =>
  successResponse(res, await service.setSetting(actorOf(req), req.body.setting, meta(req)), 'messages.support_access_updated');

export const approve = async (req: Request, res: Response) => successResponse(res, await service.approve(actorOf(req), req.params.id as string, meta(req)), 'messages.support_session_approved');
export const decline = async (req: Request, res: Response) => successResponse(res, await service.decline(actorOf(req), req.params.id as string, meta(req)), 'messages.support_session_declined');
export const end = async (req: Request, res: Response) => successResponse(res, await service.end(actorOf(req), req.params.id as string, meta(req)), 'messages.support_session_ended');
