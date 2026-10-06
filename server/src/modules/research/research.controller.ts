import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import * as service from './research.service';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const surfaceAreas = async (req: Request, res: Response) =>
  successResponse(res, await service.surfaceAreasForExam(req.params.id as string, actorOf(req)));

export const calibration = async (req: Request, res: Response) =>
  successResponse(res, await service.calibration(req.query.exam_a as string, req.query.exam_b as string, actorOf(req)));

export const change = async (req: Request, res: Response) =>
  successResponse(res, await service.change(req.query.exam_a as string, req.query.exam_b as string, actorOf(req)));
