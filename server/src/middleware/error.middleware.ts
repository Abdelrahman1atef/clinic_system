import { Request, Response, NextFunction } from 'express';

export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
  console.error(err.stack);
  
  const status = err.status || 500;
  // Use translation if req.t is available (added by i18next-http-middleware)
  const message = (req as any).t ? (req as any).t(err.message, { defaultValue: err.message || 'Internal Server Error' }) : (err.message || 'Internal Server Error');

  res.status(status).json({
    status: 'error',
    message,
    error: process.env.NODE_ENV === 'development' ? err.stack : undefined
  });
};
