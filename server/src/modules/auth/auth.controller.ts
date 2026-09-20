import { Request, Response, NextFunction } from 'express';
import * as authService from './auth.service';
import { successResponse, errorResponse } from '../../utils/response';

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body;
    const { user, token } = await authService.loginUser(email, password);
    return successResponse(res, { user, token }, 'messages.login_success');
  } catch (error: any) {
    if (error.message === 'Invalid email or password' || error.message === 'User account is not active') {
      return errorResponse(res, 401, error.message);
    }
    next(error);
  }
};

export const refresh = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return successResponse(res, null, 'messages.refresh_endpoint');
  } catch (error) {
    next(error);
  }
};

export const logout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return successResponse(res, null, 'messages.logout_endpoint');
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return successResponse(res, null, 'messages.forgot_password_endpoint');
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return successResponse(res, null, 'messages.reset_password_endpoint');
  } catch (error) {
    next(error);
  }
};
