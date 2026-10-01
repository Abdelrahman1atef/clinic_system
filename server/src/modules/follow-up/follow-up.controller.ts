import { Request } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import type * as service from './follow-up.service';

/** Spec §9 rule 19 (v1.15) — the follow-up list resolves the actor this way. */
export const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};
