import type { NextFunction, Request, Response } from 'express';
import { takeSlot } from '../../middleware/rate-limit.middleware';
import { tenantRefusal } from '../../middleware/tenant-status.middleware';
import { clientIp } from '../../shared/request-meta';
import { setContextActor } from '../../shared/request-context';
import { errorResponse } from '../../utils/response';
import { identify, type DisplayIdentity } from './waiting-display.service';
import { DISPLAY_FAILURES_PER_MINUTE } from './waiting-display.constants';

const PREFIX = 'Display ';

type DisplayRequest = Request & { display?: DisplayIdentity };

/** The hall screen this request was made by (set by `authenticateDisplay`). */
export const currentDisplay = (req: Request): DisplayIdentity => {
  const display = (req as DisplayRequest).display;
  if (!display) throw new Error('currentDisplay used outside authenticateDisplay');
  return display;
};

/**
 * 044 (MVP v1.42 §8 rule 26; audit TEN-01): `Authorization: Display <key>` on the calls feed only. Any other header is not
 * ours — `next('route')` hands the request to the staff route behind `authenticate`, so the boards keep their session. The
 * key is opaque (never a JWT), so `authenticate` refuses it on every other route by construction. A bad key answers 401
 * after taking a per-address slot; a cancelled or deleted clinic is refused like any other request of that clinic.
 */
export const authenticateDisplay = async (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith(PREFIX)) return next('route');
  const display = await identify(header.slice(PREFIX.length).trim());
  if (!display) {
    await takeSlot('display', clientIp(req) ?? 'unknown', 60, DISPLAY_FAILURES_PER_MINUTE);
    return errorResponse(res, 401, 'errors.unauthorized');
  }
  setContextActor(display.organization_id);
  const refusal = await tenantRefusal(req, { organization_id: display.organization_id, roles: [] });
  if (refusal) return errorResponse(res, refusal.status, refusal.key, { code: refusal.code });
  (req as DisplayRequest).display = display;
  return next();
};
