import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse, createdResponse } from '../../utils/response';
import * as service from './treatment-plan.service';
import * as sessions from './treatment-plan.sessions';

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

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

// ---- plans --------------------------------------------------------------------------------------

export const createPlan = async (req: Request, res: Response) => {
  const plan = await service.createPlan(req.body, actorOf(req));
  return createdResponse(res, plan, 'messages.treatment_plan_created');
};

export const listPlans = async (req: Request, res: Response) =>
  successResponse(res, await service.listPlans(queryOf<service.ListQuery>(req), actorOf(req)));

export const getPlan = async (req: Request, res: Response) =>
  successResponse(res, await service.getPlan(req.params.id as string, actorOf(req)));

/** 056: sets or clears the estimate of a plan's sessions (Treatment Plans Write). */
export const setSessionCount = async (req: Request, res: Response) =>
  successResponse(res, await sessions.setExpectedSessions(req.params.id as string, req.body, actorOf(req)), 'messages.treatment_plan_updated');

export const updatePlan = async (req: Request, res: Response) => {
  const plan = await service.updatePlan(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, plan, 'messages.treatment_plan_updated');
};

// ---- lifecycle (US2) ------------------------------------------------------------------------------

export const presentPlan = async (req: Request, res: Response) => {
  const plan = await service.presentPlan(req.params.id as string, actorOf(req));
  return successResponse(res, plan, 'messages.treatment_plan_presented');
};

export const acceptPlan = async (req: Request, res: Response) => {
  const plan = await service.acceptPlan(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, plan, 'messages.treatment_plan_accepted');
};

export const cancelPlan = async (req: Request, res: Response) => {
  const plan = await service.cancelPlan(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, plan, 'messages.treatment_plan_cancelled');
};

export const amendPlan = async (req: Request, res: Response) => {
  const plan = await service.amendPlan(req.params.id as string, actorOf(req));
  return createdResponse(res, plan, 'messages.treatment_plan_amended');
};

// ---- phases -------------------------------------------------------------------------------------

export const addPhase = async (req: Request, res: Response) => {
  const phase = await service.addPhase(req.params.id as string, req.body, actorOf(req));
  return createdResponse(res, phase, 'messages.treatment_phase_added');
};

export const updatePhase = async (req: Request, res: Response) => {
  const phase = await service.updatePhase(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, phase, 'messages.treatment_phase_updated');
};

export const removePhase = async (req: Request, res: Response) => {
  const result = await service.removePhase(req.params.id as string, actorOf(req));
  return successResponse(res, result, 'messages.treatment_phase_removed');
};

// ---- planned procedures ---------------------------------------------------------------------------

export const addItem = async (req: Request, res: Response) => {
  const item = await service.addItem(req.params.id as string, req.body, actorOf(req));
  return createdResponse(res, item, 'messages.planned_procedure_added');
};

export const addItemsForTeeth = async (req: Request, res: Response) => {
  const { detail, count } = await service.addItemsForTeeth(req.params.id as string, req.body, actorOf(req));
  return createdResponse(res, detail, 'messages.planned_procedures_added', { count });
};

export const updateItem = async (req: Request, res: Response) => {
  const item = await service.updateItem(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, item, 'messages.planned_procedure_updated');
};

export const removeItem = async (req: Request, res: Response) => {
  const result = await service.removeItem(req.params.id as string, actorOf(req));
  return successResponse(res, result, 'messages.planned_procedure_removed');
};

export const completeItem = async (req: Request, res: Response) => {
  const item = await service.completeItem(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, item, 'messages.planned_procedure_completed');
};

// ---- patient list (US3/US4) ------------------------------------------------------------------------

export const listPlansForPatient = async (req: Request, res: Response) => {
  const { linkable } = queryOf<{ linkable?: boolean }>(req);
  return successResponse(res, await service.listPlansForPatient(req.params.patientId as string, actorOf(req), { linkable }));
};
