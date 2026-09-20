import { Request, Response } from 'express';
import * as authService from './auth.service';
import { successResponse } from '../../utils/response';

export const login = async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };
  const result = await authService.loginUser(email, password);
  return successResponse(res, result, 'messages.login_success');
};

// The four endpoints below are placeholders until feature 004 (auth-refresh-tokens).
export const refresh = async (_req: Request, res: Response) => successResponse(res, null, 'messages.refresh_endpoint');
export const logout = async (_req: Request, res: Response) => successResponse(res, null, 'messages.logout_endpoint');
export const forgotPassword = async (_req: Request, res: Response) => successResponse(res, null, 'messages.forgot_password_endpoint');
export const resetPassword = async (_req: Request, res: Response) => successResponse(res, null, 'messages.reset_password_endpoint');
