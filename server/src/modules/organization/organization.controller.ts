import { Request, Response } from 'express';
import * as organizationService from './organization.service';
import { successResponse } from '../../utils/response';

export const getOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.getOrganization(req.params.id as string);
  return successResponse(res, organization);
};

export const updateOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.updateOrganization(req.params.id as string, req.body);
  return successResponse(res, organization, 'messages.organization_updated');
};
