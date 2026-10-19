import type { Request, Response } from 'express';
import { clientIp, userAgent } from '../../shared/request-meta';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import * as service from './onboarding.service';

export const checklist = async (req: Request, res: Response) => successResponse(res, await service.checklist(currentUser(req)));

export const hide = async (req: Request, res: Response) =>
  successResponse(res, await service.hide(currentUser(req), { ip_address: clientIp(req), user_agent: userAgent(req) }));
