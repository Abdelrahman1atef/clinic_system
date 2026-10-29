import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import * as permissionService from '../permission/permission.service';
import * as service from './prescription.service';

/** 053 (MVP v1.51 §28.3): thin handlers — every rule lives in `prescription.service.ts`. */

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id, sid } = currentUser(req);
  return { id, organization_id, branch_id, sid };
};

const metaOf = (req: Request): service.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

const bodyOf = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

/** §20 (a): the Doctor's Prescriptions Write reaches the visits they provide. */
const writeScopeOf = (req: Request): service.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

/**
 * The visit list follows the visit's own read (017 research R3, as the encounter controller): an own-records reader who
 * records findings for every visit (the Assistant) also reaches the branch's open visits.
 */
const visitAccessOf = async (req: Request): Promise<service.VisitAccess> => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const grant = (action: string) => held.find((p) => p.resource === 'encounters' && p.action === action)?.scope;
  const own = grant('read') === 'own' || grant('read') === undefined;
  return { scope: own ? 'own' : 'all', widen: own && grant('record_findings') === 'all' };
};

export const listForEncounter = async (req: Request, res: Response) =>
  successResponse(res, await service.listForEncounter(req.params.encounterId as string, actorOf(req), await visitAccessOf(req)));

export const createDraft = async (req: Request, res: Response) =>
  createdResponse(res, await service.createDraft(req.params.encounterId as string, bodyOf(req), actorOf(req), writeScopeOf(req)), 'messages.prescription_saved');

export const listForPatient = async (req: Request, res: Response) =>
  successResponse(res, await service.listForPatient(req.params.patientId as string, actorOf(req)));

/** Phase 1b (RX16): whether the caller holds Prescriptions Read — without it (Print only) the reach is today's issued ones. */
const readsFully = async (req: Request): Promise<boolean> =>
  ((await permissionService.effectivePermissions(currentUser(req).id)) ?? []).some((p) => p.resource === 'prescriptions' && p.action === 'read');

export const getOne = async (req: Request, res: Response) =>
  successResponse(res, await service.getOne(req.params.id as string, actorOf(req), await readsFully(req)));

/** Phase 1b (RX17): the text as the patient will read it, and every channel's state. */
export const sendPreview = async (req: Request, res: Response) =>
  successResponse(res, await service.sendPreview(req.params.id as string, bodyOf(req), actorOf(req), await readsFully(req)));

/** Phase 1b (RX17): the prescription sent to the patient as text (a queued message). */
export const send = async (req: Request, res: Response) =>
  createdResponse(res, await service.send(req.params.id as string, bodyOf(req), actorOf(req), await readsFully(req), metaOf(req)), 'messages.prescription_sent');

export const updateDraft = async (req: Request, res: Response) =>
  successResponse(res, await service.updateDraft(req.params.id as string, bodyOf(req), actorOf(req), writeScopeOf(req)), 'messages.prescription_saved');

export const discardDraft = async (req: Request, res: Response) =>
  successResponse(res, await service.discardDraft(req.params.id as string, actorOf(req), writeScopeOf(req)), 'messages.prescription_discarded');

export const issue = async (req: Request, res: Response) =>
  successResponse(res, await service.issue(req.params.id as string, bodyOf(req), actorOf(req), writeScopeOf(req)), 'messages.prescription_issued');

export const cancel = async (req: Request, res: Response) =>
  successResponse(res, await service.cancel(req.params.id as string, bodyOf(req), actorOf(req), writeScopeOf(req)), 'messages.prescription_cancelled');

export const correct = async (req: Request, res: Response) =>
  successResponse(res, await service.correct(req.params.id as string, bodyOf(req), actorOf(req), writeScopeOf(req), metaOf(req)), 'messages.prescription_corrected');
