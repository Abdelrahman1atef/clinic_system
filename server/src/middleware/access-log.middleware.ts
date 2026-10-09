import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';
import { stripQuery } from '../shared/redact';

/**
 * 026 (R14, FR-019): one structured line per request, written on `res.finish` (after the body is fully sent) —
 * method, path without its query string, status, duration in milliseconds and response size. The logger's own
 * redaction format strips anything sensitive from the rest of the line (reference, organisation, user).
 */
export const accessLog = (req: Request, res: Response, next: NextFunction) => {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    logger.info('request', {
      method: req.method,
      path: stripQuery(req.originalUrl),
      status: res.statusCode,
      ms: Math.round(ms),
      bytes: Number(res.getHeader('content-length')) || 0,
    });
  });
  next();
};
