import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as communicationService from './communication.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const requestMeta = (req: Request): communicationService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

const actorOf = (req: Request): communicationService.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id };
};

export const getSettings = async (req: Request, res: Response) => successResponse(res, await communicationService.getSettings(actorOf(req).organization_id));

/** The validator has checked and sanitised the body; the service reads only the documented fields. */
export const updateSettings = async (req: Request, res: Response) =>
  successResponse(res, await communicationService.updateSettings(req.body, actorOf(req), requestMeta(req)), 'messages.communication_settings_saved');
