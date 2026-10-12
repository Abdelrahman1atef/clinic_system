import type { Request, Response } from 'express';
import * as service from './platform-health.service';
import { successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';

export const overview = async (_req: Request, res: Response) => successResponse(res, await service.overview());

export const retryFailed = async (req: Request, res: Response) => {
  const result = await service.retryFailed(req.params.name as string);
  setAuditContext(res, { changes: { queue: req.params.name, retried: result.retried } });
  return successResponse(res, result, 'messages.queue_retried');
};
