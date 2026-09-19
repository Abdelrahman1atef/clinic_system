import { Request, Response, NextFunction } from 'express';
import * as authService from './auth.service';

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body;
    const { user, token } = await authService.loginUser(email, password);
    res.status(200).json({ user, token });
  } catch (error: any) {
    if (error.message === 'Invalid email or password' || error.message === 'User account is not active') {
      return res.status(401).json({ message: error.message });
    }
    next(error);
  }
};

export const refresh = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // TODO: implement refresh logic
    res.status(200).json({ message: 'Refresh endpoint' });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // TODO: implement logout logic
    res.status(200).json({ message: 'Logout endpoint' });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // TODO: implement forgot password logic
    res.status(200).json({ message: 'Forgot password endpoint' });
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // TODO: implement reset password logic
    res.status(200).json({ message: 'Reset password endpoint' });
  } catch (error) {
    next(error);
  }
};
