import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as devService from './dev.service';
import { successResponse } from '../../utils/response';
import { setSessionCookie } from '../../shared/cookies';

export const listQuickLoginUsers = async (_req: Request, res: Response) => {
  const users = await devService.listQuickLoginUsers();
  return successResponse(res, users);
};

export const quickLogin = async (req: Request, res: Response) => {
  const { user_id } = req.body as { user_id: string };
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await devService.quickLogin(user_id, { user_agent: meta.user_agent }, meta);
  // 026 (R1): the development quick login hands out exactly the same cookie session a typed sign-in would.
  setSessionCookie(res, result.refreshToken);
  const { refreshToken: _omitted, ...body } = result;
  return successResponse(res, body, 'messages.dev_quick_login_success');
};
