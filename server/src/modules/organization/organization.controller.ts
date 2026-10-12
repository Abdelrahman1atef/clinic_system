import { Request, Response } from 'express';
import * as organizationService from './organization.service';
import { successResponse, fileResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { IMAGE_CACHE_CONTROL } from '../../shared/images';

export const getOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.getOrganization(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, organization);
};

export const updateOrganization = async (req: Request, res: Response) => {
  const organization = await organizationService.updateOrganization(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, organization, 'messages.organization_updated');
};

export const uploadLogo = async (req: Request, res: Response) => {
  const file = req.file as unknown as { buffer: Buffer };
  const organization = await organizationService.uploadLogo(req.params.id as string, file, currentUser(req).organization_id);
  return successResponse(res, organization, 'messages.organization_logo_updated');
};

export const getLogo = async (req: Request, res: Response) => {
  const image = await organizationService.openLogo(req.params.id as string, currentUser(req).organization_id);
  return fileResponse(res, { ...image, inline: true, cacheControl: IMAGE_CACHE_CONTROL });
};
