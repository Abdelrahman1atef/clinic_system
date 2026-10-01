import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import { pick } from '../../shared/validation';
import * as permissionService from '../permission/permission.service';
import * as service from './intake.service';
import { INTAKE_BODY_FIELDS } from './intake.constants';

/** Spec §9 `VisitIntake` (v1.15) — every handler resolves the actor this way. */
export const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** Spec §20 qualifier (a): the scope of the grant the route's last guard resolved (research R3). */
const scopeOf = (req: Request): service.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

const requestMeta = (req: Request): service.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

const bodyOf = (req: Request) => pick(req.body as Record<string, unknown>, INTAKE_BODY_FIELDS) as Record<string, unknown>;

const saved = (res: Response, result: service.SaveResult) =>
  result.created ? createdResponse(res, result.intake, 'messages.intake_saved') : successResponse(res, result.intake, 'messages.intake_saved');

export const getForAppointment = async (req: Request, res: Response) =>
  successResponse(res, await service.getForAppointment(req.params.appointmentId as string, actorOf(req), scopeOf(req), requestMeta(req)));

export const saveForAppointment = async (req: Request, res: Response) =>
  saved(res, await service.saveForAppointment(req.params.appointmentId as string, bodyOf(req), actorOf(req), scopeOf(req), requestMeta(req)));

/**
 * 020 research R4, built like the encounter controller's `findingAccessOf`: a caller whose Encounters Read is
 * own-records-only and who holds *Record intake* with scope `all` (the Assistant) also reaches the in-progress
 * visits of their branch.
 */
const visitAccessOf = async (req: Request): Promise<service.VisitAccess> => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const grant = (action: string) => held.find((p) => p.resource === 'encounters' && p.action === action)?.scope;
  const own = grant('read') === 'own' || grant('read') === undefined;
  return { scope: own ? 'own' : 'all', widen: own && grant('record_intake') === 'all' };
};

export const getForEncounter = async (req: Request, res: Response) =>
  successResponse(res, await service.getForEncounter(req.params.encounterId as string, actorOf(req), await visitAccessOf(req)));

export const saveForEncounter = async (req: Request, res: Response) =>
  saved(res, await service.saveForEncounter(req.params.encounterId as string, bodyOf(req), actorOf(req), await visitAccessOf(req), requestMeta(req)));
