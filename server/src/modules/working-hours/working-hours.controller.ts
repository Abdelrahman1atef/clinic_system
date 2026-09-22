import { Request, Response } from 'express';
import * as service from './working-hours.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createWorkingHours = async (req: Request, res: Response) => {
  const row = await service.createWorkingHours(req.params.branchId as string, req.body, currentUser(req).organization_id);
  return createdResponse(res, row, 'messages.working_hours_created');
};

export const listWorkingHours = async (req: Request, res: Response) => {
  const rows = await service.listWorkingHours(req.params.branchId as string, currentUser(req).organization_id);
  return successResponse(res, rows);
};

export const updateWorkingHours = async (req: Request, res: Response) => {
  const row = await service.updateWorkingHours(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, row, 'messages.working_hours_updated');
};

export const deleteWorkingHours = async (req: Request, res: Response) => {
  const row = await service.deleteWorkingHours(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, row, 'messages.working_hours_deleted');
};
