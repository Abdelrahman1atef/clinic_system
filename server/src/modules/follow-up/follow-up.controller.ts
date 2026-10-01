import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { successResponse } from '../../utils/response';
import * as service from './follow-up.service';

/** Spec §9 rule 19 (v1.15) — the follow-up list resolves the actor this way. */
export const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** Spec §20 qualifier (a): the Doctor's `follow_ups:read` is own-records-only. */
const scopeOf = (req: Request): service.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

export const list = async (req: Request, res: Response) =>
  successResponse(res, await service.list(matchedData(req, { locations: ['query'] }) as service.ListQuery, actorOf(req), scopeOf(req)));
