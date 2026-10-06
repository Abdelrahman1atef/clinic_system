import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import * as service from './microbiology.service';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const listForPatient = async (req: Request, res: Response) =>
  successResponse(res, await service.listForPatient(req.params.patientId as string, actorOf(req)));

export const getSample = async (req: Request, res: Response) => successResponse(res, await service.getSample(req.params.id as string, actorOf(req)));

export const createSample = async (req: Request, res: Response) =>
  createdResponse(res, await service.createSample(req.params.patientId as string, req.body, actorOf(req)), 'messages.microbiology_sample_recorded');

export const updateSample = async (req: Request, res: Response) =>
  successResponse(res, await service.updateSample(req.params.id as string, req.body, actorOf(req)), 'messages.microbiology_sample_updated');

export const deleteSample = async (req: Request, res: Response) => {
  await service.deleteSample(req.params.id as string, actorOf(req));
  return successResponse(res, null, 'messages.microbiology_sample_deleted');
};
