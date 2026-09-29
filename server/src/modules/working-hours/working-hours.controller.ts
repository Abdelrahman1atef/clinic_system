import { Request, Response } from 'express';
import * as service from './working-hours.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): service.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

export const createWorkingHours = async (req: Request, res: Response) => {
  const row = await service.createWorkingHours(req.params.branchId as string, req.body, currentUser(req).organization_id);
  return createdResponse(res, row, 'messages.working_hours_created');
};

export const listWorkingHours = async (req: Request, res: Response) => {
  const rows = await service.listWorkingHours(req.params.branchId as string, currentUser(req).organization_id);
  return successResponse(res, rows);
};

export const updateWorkingHours = async (req: Request, res: Response) => {
  const row = await service.updateWorkingHours(req.params.id as string, req.body, currentUser(req).organization_id, actorOf(req), requestMeta(req));
  return successResponse(res, row, 'messages.working_hours_updated');
};

export const deleteWorkingHours = async (req: Request, res: Response) => {
  const row = await service.deleteWorkingHours(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, row, 'messages.working_hours_deleted');
};

export const copyWorkingHours = async (req: Request, res: Response) => {
  const rows = await service.copyWorkingHours(req.params.branchId as string, req.body, actorOf(req), requestMeta(req));
  return successResponse(res, rows, 'messages.working_hours_copied');
};
