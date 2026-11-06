import type { NextFunction, Request, Response } from 'express';
import { setContextActor } from '../shared/request-context';
import { SAFE_METHODS } from '../config/tenant-status';
import { isTombstoned } from '../shared/tenant-status';
import { errorResponse } from '../utils/response';
import { authenticatePlatform, type PlatformRequest } from './platform-auth.middleware';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 028 (research R1): a console request under `/tenants/:id/...` acts on that one clinic. Platform repositories use the
 * audited bypass client, but any clinic service the route calls on the clinic's behalf (channel settings, a reset
 * link, ending sessions) runs under row-level security — so the request context carries the clinic's id for the whole
 * request, and those queries see that clinic's rows and nothing else.
 */
const scopeOnly = (req: Request): void => {
  const id = req.params.id;
  if (typeof id === 'string' && UUID.test(id)) setContextActor(id);
};

/**
 * 034 (section 25 L10), todo-later 666: nothing reaches a deleted organisation - the clinic side refuses every request (`tenantRefusal`), and so does the console: a
 * change under `/tenants/:id/...` of a deleted (tombstoned or missing) clinic answers 403 `organization_deleted` before any service runs. Reads still answer (the
 * tenant card, its status history and the deletion record stay readable). The status is the same 60-second cached one the clinic side reads.
 */
export const refuseWritesToDeletedClinic = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const id = req.params.id;
  if (SAFE_METHODS.includes(req.method.toUpperCase()) || typeof id !== 'string' || !UUID.test(id)) return next();
  try {
    if (await isTombstoned(id)) {
      // only a signed-in operator is told: anyone else still gets the route's own 401, so the answer never says which ids are deleted or missing
      await authenticatePlatform(req as PlatformRequest, res, () => {
        errorResponse(res, 403, 'errors.organization_deleted', { code: 'organization_deleted' });
      });
      return;
    }
  } catch {
    errorResponse(res, 503, 'errors.service_unavailable');
    return;
  }
  next();
};

/** The one layer mounted under `/tenants/:id` (the platform router counts its layers): the clinic's context for the request, then the deleted-clinic guard above. */
export const scopeToTenant = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  scopeOnly(req);
  return refuseWritesToDeletedClinic(req, res, next);
};
