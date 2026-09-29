import { Request, Response } from 'express';
import * as authService from './auth.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const sessionContext = (req: Request) => ({ user_agent: req.get('user-agent') ?? null });

export const login = async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };
  const result = await authService.loginUser(email, password, sessionContext(req));
  return successResponse(res, result, 'messages.login_success');
};

export const refresh = async (req: Request, res: Response) => {
  const result = await authService.refreshSession(String(req.body.refresh_token), sessionContext(req));
  return successResponse(res, result, 'messages.token_refreshed');
};

export const logout = async (req: Request, res: Response) => {
  const { refresh_token, all } = req.body as { refresh_token?: string; all?: boolean | string };
  await authService.logout(currentUser(req).id, refresh_token, all === true || all === 'true');
  return successResponse(res, null, 'messages.logout_success');
};

export const forgotPassword = async (req: Request, res: Response) => {
  const t = (req as Request & { t: Translate }).t;
  await authService.forgotPassword(String(req.body.email), t);
  return successResponse(res, null, 'messages.forgot_password_sent');
};

export const resetPassword = async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as { token: string; newPassword: string };
  const forwarded = req.get('x-forwarded-for');
  const meta = { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
  const result = await authService.resetPassword(token, newPassword, sessionContext(req), meta);
  return successResponse(res, result, 'messages.password_reset_success');
};
