import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';

export const auditLog = (req: AuthRequest, res: Response, next: NextFunction) => {
  res.on('finish', () => {
    // Basic audit log implementation
    // In a real application, this should be sent to a message queue or stored in a DB
    const log = {
      timestamp: new Date().toISOString(),
      method: req.method,
      url: req.originalUrl,
      userId: req.user?.id || 'unauthenticated',
      organizationId: req.user?.organization_id || 'unknown',
      status: res.statusCode,
      ip: req.ip
    };
    console.log('[AUDIT]', JSON.stringify(log));
  });
  next();
};
