import type { NextFunction, Request, Response } from 'express';
import { loadOrganizationContext, setContextActor } from '../shared/request-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 028 (research R1): a console request under `/tenants/:id/...` acts on that one clinic. Platform repositories use the
 * audited bypass client, but any clinic service the route calls on the clinic's behalf (channel settings, a reset
 * link, ending sessions) runs under row-level security — so the request context carries the clinic's id for the whole
 * request, and those queries see that clinic's rows and nothing else.
 */
export const scopeToTenant = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const id = req.params.id;
  if (typeof id === 'string' && UUID.test(id)) {
    setContextActor(id);
    // 045: a clinic amount formatted for the console is in that clinic's currency digits.
    try {
      await loadOrganizationContext();
    } catch (err) {
      return next(err);
    }
  }
  next();
};
