import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './cash-count.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission, type PermissionRequest } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { forbidden } from '../../shared/errors';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const metaOf = (req: Request): service.Meta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** Only `all` reads anyone's; `own` (a) or any narrower scope reads the reader's own (a cashier always sees their own counts and result). Fails closed. */
const scopeOf = (req: Request): service.Scope => (resolvedPermission(req as PermissionRequest)?.scope === 'all' ? 'all' : 'self');

export const getPosition = async (req: Request, res: Response) =>
  successResponse(res, await service.position(matchedData(req, { locations: ['query'] }), actorOf(req), scopeOf(req)));

export const count = async (req: Request, res: Response) => createdResponse(res, await service.count(req.body, actorOf(req)), 'messages.cash_count_recorded');

export const list = async (req: Request, res: Response) =>
  successResponse(res, await service.list(matchedData(req, { locations: ['query'] }) as service.ListQuery, actorOf(req), scopeOf(req)));

export const getOne = async (req: Request, res: Response) => successResponse(res, await service.get(req.params.id as string, actorOf(req), scopeOf(req)));

export const review = async (req: Request, res: Response) => successResponse(res, await service.review(req.params.id as string, req.body, actorOf(req), metaOf(req)), 'messages.cash_count_reviewed');

export const voidCount = async (req: Request, res: Response) => successResponse(res, await service.voidCount(req.params.id as string, req.body, actorOf(req), metaOf(req)), 'messages.cash_count_voided');

export const correctHandover = async (req: Request, res: Response) => {
  if ((req as Request & { supportSession?: unknown }).supportSession) throw forbidden();
  return createdResponse(res, await service.correctHandover(req.params.id as string, {
    idempotency_key: req.get('Idempotency-Key') ?? '', reason: req.body.reason,
  }, actorOf(req), metaOf(req)), 'messages.cash_handover_corrected');
};
