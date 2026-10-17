import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './limit.service';
import { noContentResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import type { LimitKeyName } from '../plan/plan.constants';

export const detail = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.detail(id));
};

export const setOverride = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const input = matchedData(req, { locations: ['body'] }) as service.OverrideInput;
  return successResponse(res, await service.setOverride(id, req.params.limit as LimitKeyName, input, currentAdmin(req).id), 'messages.limit_override_set');
};

export const removeOverride = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  await service.removeOverride(id, req.params.limit as LimitKeyName);
  return noContentResponse(res);
};

export const ending = async (req: Request, res: Response) => {
  const { days } = matchedData(req, { locations: ['query'] }) as { days?: number };
  return successResponse(res, await service.ending(days ?? 14));
};
