import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './department.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';

const metaOf = (req: Request): service.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id };
};
const bodyOf = <T,>(req: Request) => matchedData(req, { locations: ['body'], includeOptionals: true }) as T;

export const listDepartments = async (req: Request, res: Response) =>
  successResponse(res, await service.list(actorOf(req), req.query.branch_id as string | undefined));

export const getDepartment = async (req: Request, res: Response) =>
  successResponse(res, await service.get(req.params.id as string, actorOf(req)));

export const createDepartment = async (req: Request, res: Response) => {
  const department = await service.create(bodyOf<service.DepartmentInput>(req), actorOf(req), metaOf(req));
  return createdResponse(res, department, 'messages.department_created');
};

export const updateDepartment = async (req: Request, res: Response) =>
  successResponse(
    res,
    await service.update(req.params.id as string, bodyOf<Partial<Omit<service.DepartmentInput, 'branch_id'>>>(req), actorOf(req), metaOf(req)),
    'messages.department_updated'
  );

export const deleteDepartment = async (req: Request, res: Response) =>
  successResponse(res, await service.remove(req.params.id as string, actorOf(req), metaOf(req)), 'messages.department_deleted');

export const addDepartmentMember = async (req: Request, res: Response) =>
  successResponse(res, await service.addMember(req.params.id as string, req.body.user_id as string, actorOf(req), metaOf(req)), 'messages.department_updated');

export const removeDepartmentMember = async (req: Request, res: Response) =>
  successResponse(res, await service.removeMember(req.params.id as string, req.params.userId as string, actorOf(req), metaOf(req)), 'messages.department_updated');

export const addDepartmentService = async (req: Request, res: Response) =>
  successResponse(res, await service.addService(req.params.id as string, req.body.service_id as string, actorOf(req), metaOf(req)), 'messages.department_updated');

export const removeDepartmentService = async (req: Request, res: Response) =>
  successResponse(res, await service.removeService(req.params.id as string, req.params.serviceId as string, actorOf(req), metaOf(req)), 'messages.department_updated');
