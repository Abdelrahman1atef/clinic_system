import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import { pick } from '../../shared/validation';
import * as service from './perio.service';

/** Spec §10 Periodontal Charting (v1.12) — every handler resolves the actor this way (research R2). */
export const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const TOOTH_FIELDS = [
  'skipped', 'mobility', 'furcation', 'notes', 'sites', 'expected_updated_at',
  'phenotype', 'ktw_b', 'ktw_l', 'miller_b', 'miller_l', 'cej_visible_b', 'cej_visible_l', 'step_b', 'step_l',
  'implant_status',
] as const;

export const listForPatient = async (req: Request, res: Response) =>
  successResponse(res, await service.listExams(req.params.patientId as string, actorOf(req)));

export const start = async (req: Request, res: Response) => {
  const exam = await service.startExam(req.params.patientId as string, req.body, actorOf(req));
  return createdResponse(res, exam, 'messages.perio_exam_started');
};

export const getOne = async (req: Request, res: Response) =>
  successResponse(res, await service.getExam(req.params.id as string, actorOf(req)));

export const updateHeader = async (req: Request, res: Response) =>
  successResponse(res, await service.updateHeader(req.params.id as string, req.body, actorOf(req)));

export const saveTooth = async (req: Request, res: Response) => {
  const body = pick(req.body as Record<string, unknown>, TOOTH_FIELDS) as service.ToothBody;
  const result = await service.saveTooth(req.params.id as string, Number(req.params.toothNumber), body, actorOf(req));
  return successResponse(res, result, 'messages.perio_tooth_saved');
};

export const complete = async (req: Request, res: Response) =>
  successResponse(res, await service.completeExam(req.params.id as string, actorOf(req)), 'messages.perio_exam_completed');

export const reopen = async (req: Request, res: Response) =>
  successResponse(res, await service.reopenExam(req.params.id as string, actorOf(req)), 'messages.perio_exam_reopened');

export const remove = async (req: Request, res: Response) =>
  successResponse(res, await service.deleteExam(req.params.id as string, actorOf(req)), 'messages.perio_exam_deleted');
