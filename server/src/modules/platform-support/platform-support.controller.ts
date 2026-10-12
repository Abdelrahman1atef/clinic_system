import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './platform-support.service';
import { successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { clientIp, userAgent } from '../../shared/request-meta';

export const search = async (req: Request, res: Response) => successResponse(res, await service.search(matchedData(req, { locations: ['query'] }).q as string));

export const act = (action: service.SupportAction) => async (req: Request, res: Response) => {
  const result = await service.act(req.params.userId as string, action, currentAdmin(req).id, String(req.body.reason).trim(), { ip_address: clientIp(req), user_agent: userAgent(req) });
  setAuditContext(res, { organization_id: result.organization_id, target_id: result.user.id });
  return successResponse(res, { user: result.user }, `messages.support_${action.replace('-', '_')}`);
};
