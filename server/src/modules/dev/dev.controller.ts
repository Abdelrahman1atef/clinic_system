import { Request, Response } from 'express';
import * as devService from './dev.service';
import { successResponse } from '../../utils/response';

export const listQuickLoginUsers = async (_req: Request, res: Response) => {
  const users = await devService.listQuickLoginUsers();
  return successResponse(res, users);
};

export const quickLogin = async (req: Request, res: Response) => {
  const { user_id } = req.body as { user_id: string };
  const forwarded = req.get('x-forwarded-for');
  const user_agent = req.get('user-agent') ?? null;
  const meta = { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent };
  const result = await devService.quickLogin(user_id, { user_agent }, meta);
  return successResponse(res, result, 'messages.dev_quick_login_success');
};
