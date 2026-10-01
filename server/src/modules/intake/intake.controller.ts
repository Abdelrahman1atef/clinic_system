import { Request } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import type * as service from './intake.service';

/** Spec §9 `VisitIntake` (v1.15) — every handler resolves the actor this way. */
export const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};
