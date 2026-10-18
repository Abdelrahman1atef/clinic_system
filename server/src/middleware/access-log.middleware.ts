import { Request, Response, NextFunction } from 'express';
import { logEvent } from '../shared/log/events';
import { routeOf } from '../shared/log/route';
import { clientIp } from '../shared/request-meta';

/**
 * 026 (R14, FR-019): one structured line per request, written on `res.finish` (after the body is fully sent).
 *
 * 029 (R11, FR-002, FR-006): the catalogue event `http.request` — route *pattern* (low-variety, groups a dashboard
 * without leaking ids), status, duration, response size and the client address. `/health` and `/health/ready` are
 * skipped: the reverse-proxy line already covers them and they would otherwise dominate volume (contracts/events.md).
 */
export const accessLog = (req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/health')) return next();
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    logEvent('http.request', {
      method: req.method,
      route: routeOf(req),
      status: res.statusCode,
      ms: Math.round(ms),
      bytes: Number(res.getHeader('content-length')) || 0,
      ip: clientIp(req) ?? 'unknown',
    });
  });
  next();
};
