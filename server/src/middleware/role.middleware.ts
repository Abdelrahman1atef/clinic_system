import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';

export const requireRoles = (allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const userRoles = req.user.roles || [];
    
    // In MVP, we might just check if the user has a specific role name mapped
    // A robust system would query the DB or include roles in the JWT payload
    const hasRole = userRoles.some(role => allowedRoles.includes(role));

    if (!hasRole) {
      return res.status(403).json({ message: 'Insufficient permissions' });
    }

    next();
  };
};

export const requirePermission = (resource: string, action: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    // For MVP phase 1/2, simply allow authenticated users to pass.
    // Real implementation would check role-permission joins in DB/Cache.
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    next();
  };
};
