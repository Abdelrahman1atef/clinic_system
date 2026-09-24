import { Request } from 'express';
import { currentUser } from '../../middleware/auth.middleware';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** Spec research R1 — every treatment-plan controller function resolves the actor this way; endpoint
 * handlers are added incrementally as each user story implements its routes. */
export const actorOf = (req: Request): Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};
