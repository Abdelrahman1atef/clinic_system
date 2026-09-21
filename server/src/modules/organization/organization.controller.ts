import { Request, Response } from 'express';
import * as organizationService from './organization.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.createOrganization(req.body);
  return createdResponse(res, organization, 'messages.organization_created');
};

export const getOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.getOrganization(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, organization);
};

export const updateOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.updateOrganization(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, organization, 'messages.organization_updated');
};
