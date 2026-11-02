import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './additional-cost.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission, type PermissionRequest } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const metaOf = (req: Request): service.Meta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** A Doctor's grants are (a) - their own plans; every other holder works on all. */
const scopeOf = (req: Request): service.Scope => (resolvedPermission(req as PermissionRequest)?.scope === 'own' ? 'own' : 'all');

export const listForPlan = async (req: Request, res: Response) => successResponse(res, await service.listForPlan(req.params.id as string, actorOf(req)));

export const requestCost = async (req: Request, res: Response) =>
  createdResponse(res, await service.requestCost(req.params.id as string, req.body, actorOf(req), scopeOf(req), metaOf(req)), 'messages.additional_cost_requested');

export const queue = async (req: Request, res: Response) => {
  const granted = (req as PermissionRequest).permissions ?? [];
  const consent = granted.find((g) => g.action === 'record_consent');
  const can = { consent: !!consent, approve: granted.some((g) => g.action === 'approve'), own: consent?.scope === 'own' };
  return successResponse(res, await service.queue(matchedData(req, { locations: ['query'] }) as { status?: never; patient_id?: string; skip?: number; take?: number }, actorOf(req), can));
};

export const recordConsent = async (req: Request, res: Response) =>
  successResponse(res, await service.recordConsent(req.params.id as string, req.body, actorOf(req), scopeOf(req), metaOf(req)), 'messages.additional_cost_consent_recorded');

export const decide = async (req: Request, res: Response) =>
  successResponse(res, await service.decide(req.params.id as string, req.body, actorOf(req), metaOf(req)), 'messages.additional_cost_decided');

export const withdraw = async (req: Request, res: Response) =>
  successResponse(res, await service.withdraw(req.params.id as string, actorOf(req), metaOf(req)), 'messages.additional_cost_withdrawn');
