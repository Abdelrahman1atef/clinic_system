import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';

export const requireRoles = (allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ status: 'error', message: (req as any).t ? (req as any).t('errors.unauthorized') : 'Authentication required' });
    }

    const userRoles = req.user.roles || [];
    const hasRole = userRoles.some(role => allowedRoles.includes(role));

    if (!hasRole) {
      return res.status(403).json({ status: 'error', message: (req as any).t ? (req as any).t('errors.forbidden') : 'Insufficient permissions' });
    }

    next();
  };
};

export const requirePermission = (resource: string, action: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    // For MVP phase 1/2, simply allow authenticated users to pass.
    // Real implementation would check role-permission joins in DB/Cache.
    if (!req.user) {
      return res.status(401).json({ status: 'error', message: (req as any).t ? (req as any).t('errors.unauthorized') : 'Authentication required' });
    }
    next();
  };
};
