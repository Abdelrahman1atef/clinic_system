import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as providerService from './provider.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';

export const listProviders = async (req: Request, res: Response) => {
  const { branch_id } = matchedData(req, { locations: ['query'] }) as { branch_id?: string };
  return successResponse(res, await providerService.listProviders(currentUser(req).organization_id, branch_id));
};

export const getSchedule = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const { branch_id } = matchedData(req, { locations: ['query'] }) as { branch_id?: string };
  return successResponse(res, await providerService.getSchedule(req.params.id as string, branch_id ?? user.branch_id, user.organization_id));
};

export const setSchedule = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const { branch_id, entries } = matchedData(req, { locations: ['body'] }) as { branch_id?: string; entries: providerService.ScheduleEntryInput[] };
  const manager = await providerService.canManageUsers(user.id);
  const schedule = await providerService.setSchedule(req.params.id as string, branch_id ?? user.branch_id, entries ?? [], user, manager, { ip_address: clientIp(req), user_agent: userAgent(req) });
  return successResponse(res, schedule, 'messages.schedule_updated');
};
