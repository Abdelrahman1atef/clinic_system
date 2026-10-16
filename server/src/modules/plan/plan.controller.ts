import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './plan.service';
import { createdResponse, noContentResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

export const listModules = async (_req: Request, res: Response) => successResponse(res, service.modules());

export const list = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { status?: 'active' | 'retired' };
  return successResponse(res, await service.list(q.status));
};

export const create = async (req: Request, res: Response) => {
  const plan = await service.create(matchedData(req, { locations: ['body'] }) as service.PlanInput, currentAdmin(req).id);
  setAuditContext(res, { target_id: plan.id });
  return createdResponse(res, plan, 'messages.plan_created');
};

export const update = async (req: Request, res: Response) =>
  successResponse(res, await service.update(req.params.id as string, matchedData(req, { locations: ['body'] }) as service.PlanPatch), 'messages.plan_updated');

export const retire = async (req: Request, res: Response) => successResponse(res, await service.setStatus(req.params.id as string, 'retired'), 'messages.plan_retired');

export const unretire = async (req: Request, res: Response) => successResponse(res, await service.setStatus(req.params.id as string, 'active'), 'messages.plan_unretired');

export const remove = async (req: Request, res: Response) => {
  await service.remove(req.params.id as string);
  return noContentResponse(res);
};
