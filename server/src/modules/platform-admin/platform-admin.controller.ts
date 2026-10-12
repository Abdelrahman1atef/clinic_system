import type { Request, Response } from 'express';
import * as service from './platform-admin.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { setAuditContext } from '../platform-audit/platform-audit.service';

type Translate = (key: string, options?: Record<string, unknown>) => string;
const translator = (req: Request): Translate => (req as Request & { t: Translate }).t;

export const listAdmins = async (_req: Request, res: Response) => successResponse(res, await service.listAdmins());

export const inviteAdmin = async (req: Request, res: Response) => {
  const { name, email, role } = req.body as service.InviteInput;
  const invited = await service.inviteAdmin({ name, email, role }, currentAdmin(req).id, translator(req));
  setAuditContext(res, { target_id: invited.id });
  return createdResponse(res, invited, 'messages.platform_admin_invited');
};

export const updateAdmin = async (req: Request, res: Response) => {
  const { role, status } = req.body as service.UpdateInput;
  return successResponse(res, await service.updateAdmin(req.params.id as string, { role, status }), 'messages.platform_admin_updated');
};

export const resetFactor = async (req: Request, res: Response) =>
  successResponse(res, await service.resetFactor(req.params.id as string, currentAdmin(req).id, translator(req)), 'messages.platform_factor_reset');
