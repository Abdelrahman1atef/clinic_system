import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as encounterService from './encounter.service';
import { visitCategoryOf, type VisitCategoryQuery } from './encounter.visit-category';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import * as permissionService from '../permission/permission.service';
import { expectedVersion, requiredVersion } from '../../shared/version';
import { validationError } from '../../shared/errors';

const actorOf = (req: Request): encounterService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const scopeOf = (req: Request): encounterService.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

/**
 * 017 research R3: the caller's finding access, resolved once per request. A caller whose read scope is `own` and
 * who holds `encounters:record_findings` with scope `all` (an assistant) also reaches the in-progress visits of
 * their branch; diagnoses and chronic conditions additionally need `encounters:update`.
 */
const findingAccessOf = async (req: Request): Promise<encounterService.FindingAccess & { permissions: string[] }> => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const grant = (action: string) => held.find((p) => p.resource === 'encounters' && p.action === action)?.scope;
  const read = grant('read') === 'own' || grant('read') === undefined ? 'own' : 'all';
  const update = grant('update');
  return {
    scope: (update ?? read) === 'own' ? 'own' : 'all',
    widen: read === 'own' && grant('record_findings') === 'all',
    canDiagnose: update !== undefined,
    permissions: held.map((permission) => `${permission.resource}:${permission.action}`),
  };
};

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

/** 021: the encounter-driven appointment changes are audited by the services, with the request's origin. */
const requestMeta = (req: Request): encounterService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

export const createEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.createEncounter(req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, encounter, 'messages.encounter_created');
};

export const listEncounters = async (req: Request, res: Response) => {
  const access = await findingAccessOf(req);
  const i18n = req as AuthRequest & { language?: string };
  const reader = { language: i18n.language?.toLowerCase().startsWith('ar') ? ('ar' as const) : ('en' as const), supportSession: Boolean(i18n.supportSession) };
  const actor = actorOf(req);
  actor.permissions = access.permissions;
  return successResponse(res, await encounterService.listEncounters(queryOf<encounterService.ListQuery>(req), actor, scopeOf(req), access.widen, reader));
};

export const getEncounter = async (req: Request, res: Response) => {
  const access = await findingAccessOf(req);
  const actor = { ...actorOf(req), permissions: access.permissions };
  return successResponse(res, await encounterService.getEncounterDetail(req.params.id as string, actor, scopeOf(req), access.widen));
};

export const updateEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.updateEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_updated');
};

/** 021 research R11: the follow-up of an in-progress or completed visit (Encounters Update with its scope). */
export const updateFollowUp = async (req: Request, res: Response) => {
  const encounter = await encounterService.updateFollowUp(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'encounter.follow_up_updated');
};

/** 021 research R35 (MVP v1.16 §9 rule 24): *Treatment finished* (Encounters Update with its scope). */
export const setCase = async (req: Request, res: Response) => {
  const closed = req.body.closed as boolean;
  const encounter = await encounterService.setCaseClosed(req.params.id as string, closed, requiredVersion(req.body), actorOf(req), scopeOf(req));
  return successResponse(res, encounter, closed ? 'encounter.case_closed' : 'encounter.case_reopened');
};

/** 056: link or unlink the visit's treatment plan (a session of it). */
export const classifyVisit = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.classifyVisit(req.params.id as string, req.body as Record<string, unknown>, actorOf(req), scopeOf(req)));

export const setTreatmentPlan = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.setTreatmentPlan(
    req.params.id as string,
    (req.body.treatment_plan_id as string | null | undefined) ?? null,
    requiredVersion(req.body),
    actorOf(req),
    scopeOf(req),
  ));

/** 021 research R35 — GET /appointments/visit-category (Appointments Read with its scope, resolved by the gate). */
export const visitCategory = async (req: Request, res: Response) =>
  successResponse(res, await visitCategoryOf(queryOf<VisitCategoryQuery>(req), actorOf(req), scopeOf(req)));

export const completeEncounter = async (req: Request, res: Response) => {
  // #538: `reason` names why a visit with nothing recorded is being closed; absent on a visit that has work.
  const encounter = await encounterService.completeEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req), requestMeta(req));
  return successResponse(res, encounter, 'messages.encounter_completed');
};

export const cancelEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.cancelEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req), requestMeta(req));
  return successResponse(res, encounter, 'messages.encounter_cancelled');
};

export const reopenEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.reopenEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_reopened');
};

/**
 * 079 #146 (T127): `Idempotency-Key` names the request. A retry after a lost answer replays the finding it recorded (200); the call that
 * recorded it answers 201. Absent, the write behaves as it always has.
 */
export const addDiagnosis = async (req: Request, res: Response) => {
  const key = req.get('Idempotency-Key')?.trim();
  if (key && (key.length < 8 || key.length > 128)) throw validationError([{ field: 'Idempotency-Key', key: 'errors.idempotency_key_invalid' }]);
  const { diagnosis, replayed } = await encounterService.addDiagnosis(
    req.params.id as string, req.body, actorOf(req), await findingAccessOf(req), key || null,
  );
  return replayed ? successResponse(res, diagnosis, 'messages.diagnosis_added') : createdResponse(res, diagnosis, 'messages.diagnosis_added');
};

export const listDiagnoses = async (req: Request, res: Response) => {
  const access = await findingAccessOf(req);
  return successResponse(res, await encounterService.listDiagnoses(req.params.id as string, actorOf(req), scopeOf(req), access.widen));
};

export const updateDiagnosis = async (req: Request, res: Response) => {
  const diagnosis = await encounterService.updateDiagnosis(req.params.id as string, req.body, actorOf(req), await findingAccessOf(req));
  return successResponse(res, diagnosis, 'messages.diagnosis_updated');
};

export const removeDiagnosis = async (req: Request, res: Response) => {
  const result = await encounterService.removeDiagnosis(req.params.id as string, actorOf(req), await findingAccessOf(req));
  return successResponse(res, result, 'messages.diagnosis_removed');
};

/** 021 research R12 (MVP v1.16 §9 rule 22): the chart's coded suggestions, located like the visit's findings. */
export const listFindingSuggestions = async (req: Request, res: Response) => {
  const access = await findingAccessOf(req);
  return successResponse(res, await encounterService.listFindingSuggestions(req.params.id as string, actorOf(req), scopeOf(req), access.widen));
};

/** 021 research R12: 201 for a new dismissal, 200 when the suggestion was already dismissed for this visit. */
export const dismissFindingSuggestion = async (req: Request, res: Response) => {
  const { dismissal, created } = await encounterService.dismissFindingSuggestion(req.params.id as string, req.body, actorOf(req), await findingAccessOf(req), requestMeta(req));
  return (created ? createdResponse : successResponse)(res, dismissal, 'encounter.suggestion_dismissed');
};

/**
 * 079 #146 (T127): `Idempotency-Key` names the request. A retry after a lost answer replays the line it created; the same key with a
 * different request is refused. Absent, the write behaves as it always has.
 */
export const addProcedure = async (req: Request, res: Response) => {
  const key = req.get('Idempotency-Key')?.trim();
  if (key && (key.length < 8 || key.length > 128)) throw validationError([{ field: 'Idempotency-Key', key: 'errors.idempotency_key_invalid' }]);
  const { procedure, replayed } = await encounterService.addProcedure(req.params.id as string, req.body, actorOf(req), scopeOf(req), key || null);
  // 201 only for the call that recorded the line: a replay is 200, so a client cannot read it as a second charge.
  return replayed ? successResponse(res, procedure, 'messages.procedure_added') : createdResponse(res, procedure, 'messages.procedure_added');
};

export const listProcedures = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.listProcedures(req.params.id as string, actorOf(req), scopeOf(req)));

export const updateProcedure = async (req: Request, res: Response) => {
  const procedure = await encounterService.updateProcedure(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, procedure, 'messages.procedure_updated');
};

export const removeProcedure = async (req: AuthRequest, res: Response) =>
  successResponse(res, await encounterService.removeProcedure(req.params.id as string, req.body, actorOf(req), scopeOf(req), {
    ...requestMeta(req), impersonator_id: req.supportSession?.adminId ?? null, support_session_id: req.supportSession?.id ?? null,
  }));
