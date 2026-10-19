import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './specialty.service';
import { createdResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { currentUser } from '../../middleware/auth.middleware';

// includeOptionals: an explicit null (clear the parent or the anchor) is skipped by `optional({ values: 'null' })`, so a
// patch must ask for optional fields too to see it; absent fields stay undefined and Prisma leaves them alone.
const bodyOf = <T>(req: Request, includeOptionals = false) => matchedData(req, { locations: ['body'], includeOptionals }) as T;

export const listRegions = async (_req: Request, res: Response) => successResponse(res, await service.listRegions());

export const createRegion = async (req: Request, res: Response) => {
  const region = await service.createRegion(bodyOf<service.RegionInput>(req));
  setAuditContext(res, { target_id: region.id });
  return createdResponse(res, region, 'messages.body_region_created');
};

export const updateRegion = async (req: Request, res: Response) =>
  successResponse(res, await service.updateRegion(req.params.id as string, bodyOf<service.RegionPatch>(req, true)), 'messages.body_region_updated');

export const listSpecialties = async (_req: Request, res: Response) => successResponse(res, await service.listSpecialties());

export const createSpecialty = async (req: Request, res: Response) => {
  const specialty = await service.createSpecialty(bodyOf<service.SpecialtyInput>(req));
  setAuditContext(res, { target_id: specialty.id });
  return createdResponse(res, specialty, 'messages.specialty_created');
};

export const updateSpecialty = async (req: Request, res: Response) =>
  successResponse(res, await service.updateSpecialty(req.params.id as string, bodyOf<service.SpecialtyPatch>(req, true)), 'messages.specialty_updated');

export const changeStatus = async (req: Request, res: Response) => {
  const input = bodyOf<{ status: Parameters<typeof service.changeStatus>[1]; note: string }>(req);
  const { specialty, changes } = await service.changeStatus(req.params.id as string, input.status, input.note, currentAdmin(req).id);
  setAuditContext(res, { changes });
  return successResponse(res, specialty, 'messages.specialty_status_changed');
};

export const statusHistory = async (req: Request, res: Response) => successResponse(res, await service.statusHistory(req.params.id as string));

export const setForOrganization = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const { specialties, changes } = await service.setForOrganization(id, bodyOf<{ specialties: service.AssignmentInput[] }>(req).specialties);
  setAuditContext(res, { changes });
  return successResponse(res, specialties, 'messages.tenant_specialties_updated');
};

/** `GET /specialties/mine` (clinic app). */
export const mine = async (req: Request, res: Response) => successResponse(res, await service.mine(currentUser(req).organization_id));
