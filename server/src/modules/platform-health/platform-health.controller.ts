import type { Request, Response } from 'express';
import * as service from './platform-health.service';
import { successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

export const overview = async (_req: Request, res: Response) => successResponse(res, await service.overview());

export const retryFailed = async (req: Request, res: Response) => {
  const result = await service.retryFailed(req.params.name as string);
  setAuditContext(res, { changes: { queue: req.params.name, retried: result.retried } });
  return successResponse(res, result, 'messages.queue_retried');
};

/** `POST /platform/health/log-drill` (029 FR-027): the platform owner's on-demand production drill. */
export const logDrill = async (req: Request, res: Response) => {
  const admin = currentAdmin(req);
  const result = service.logDrill(admin.id);
  return successResponse(res, result);
};
