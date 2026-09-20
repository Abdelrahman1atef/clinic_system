import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey_please_change';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    branch_id: string;
    organization_id: string;
    roles?: string[];
  };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ status: 'error', message: (req as any).t ? (req as any).t('errors.unauthorized') : 'Authentication required' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ status: 'error', message: (req as any).t ? (req as any).t('errors.unauthorized') : 'Invalid or expired token' });
  }
};
