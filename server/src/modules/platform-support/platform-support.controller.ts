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

/** `POST /identities/:id/factor/reset` (035, §6 rule 31): a person's shared second factor is cleared, with a reason. */
export const identityFactorReset = async (req: Request, res: Response) => {
  const result = await service.resetIdentityFactor(req.params.id as string, currentAdmin(req).id, String(req.body.reason).trim(), { ip_address: clientIp(req), user_agent: userAgent(req) });
  setAuditContext(res, { organization_id: result.organization_ids[0] ?? null, target_id: result.identity_id });
  return successResponse(res, result, 'messages.factor_reset');
};

/** `POST /tenants/:id/users/:userId/factor-reset` (028): the clinic user's second factor is cleared, with a reason. */
export const factorReset = async (req: Request, res: Response) => {
  await service.resetFactor(req.params.id as string, req.params.userId as string, currentAdmin(req).id, String(req.body.reason).trim(), { ip_address: clientIp(req), user_agent: userAgent(req) });
  setAuditContext(res, { organization_id: req.params.id as string, target_id: req.params.userId as string });
  return successResponse(res, null, 'messages.factor_reset');
};
