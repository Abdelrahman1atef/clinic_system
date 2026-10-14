import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as devService from './dev.service';
import { errorResponse, successResponse } from '../../utils/response';
import { PLATFORM_COOKIE, setSessionCookie } from '../../shared/cookies';
import { REFRESH_TOKEN_TTL_SECONDS } from '../platform-auth/platform-auth.constants';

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

export const platformQuickAdmin = async (_req: Request, res: Response) => {
  const admin = await devService.platformQuickAdmin();
  if (!admin) return errorResponse(res, 404, 'errors.not_found');
  return successResponse(res, { admin });
};

/** The console's one-click development sign-in: the same host-only platform cookie a typed sign-in sets. */
export const platformQuickLogin = async (req: Request, res: Response) => {
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await devService.platformQuickLogin(meta, meta);
  setSessionCookie(res, result.refreshToken, { ...PLATFORM_COOKIE, maxAgeSeconds: REFRESH_TOKEN_TTL_SECONDS });
  const { refreshToken: _omitted, ...body } = result;
  return successResponse(res, body, 'messages.dev_quick_login_success');
};
