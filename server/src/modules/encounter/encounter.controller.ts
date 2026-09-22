import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as encounterService from './encounter.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';

const actorOf = (req: Request): encounterService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const scopeOf = (req: Request): encounterService.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

export const createEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.createEncounter(req.body, actorOf(req));
  return createdResponse(res, encounter, 'messages.encounter_created');
};

export const listEncounters = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.listEncounters(queryOf<encounterService.ListQuery>(req), actorOf(req), scopeOf(req)));

export const getEncounter = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.getEncounterDetail(req.params.id as string, actorOf(req), scopeOf(req)));

export const updateEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.updateEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_updated');
};

export const completeEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.completeEncounter(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_completed');
};

export const cancelEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.cancelEncounter(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_cancelled');
};

export const reopenEncounter = async (req: Request, res: Response) => {
  const encounter = await encounterService.reopenEncounter(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, encounter, 'messages.encounter_reopened');
};

export const addDiagnosis = async (req: Request, res: Response) => {
  const diagnosis = await encounterService.addDiagnosis(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return createdResponse(res, diagnosis, 'messages.diagnosis_added');
};

export const listDiagnoses = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.listDiagnoses(req.params.id as string, actorOf(req), scopeOf(req)));

export const updateDiagnosis = async (req: Request, res: Response) => {
  const diagnosis = await encounterService.updateDiagnosis(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, diagnosis, 'messages.diagnosis_updated');
};

export const removeDiagnosis = async (req: Request, res: Response) => {
  const result = await encounterService.removeDiagnosis(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, result, 'messages.diagnosis_removed');
};

export const addProcedure = async (req: Request, res: Response) => {
  const procedure = await encounterService.addProcedure(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return createdResponse(res, procedure, 'messages.procedure_added');
};

export const listProcedures = async (req: Request, res: Response) =>
  successResponse(res, await encounterService.listProcedures(req.params.id as string, actorOf(req), scopeOf(req)));

export const updateProcedure = async (req: Request, res: Response) => {
  const procedure = await encounterService.updateProcedure(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, procedure, 'messages.procedure_updated');
};
