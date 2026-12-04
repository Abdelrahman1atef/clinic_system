import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as settingsService from './billing-settings.service';
import { successResponse } from '../../utils/response';
import * as permissionService from '../permission/permission.service';
import { currentUser } from '../../middleware/auth.middleware';

const requestMeta = (req: Request): settingsService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

export const getSettings = async (req: Request, res: Response) => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const canWrite = held.some((p) => p.resource === 'billing_settings' && p.action === 'write');
  return successResponse(res, await settingsService.getSettings(currentUser(req), canWrite));
};

export const updateSettings = async (req: Request, res: Response) =>
  successResponse(res, await settingsService.updateSettings(req.body, currentUser(req), requestMeta(req)), 'messages.billing_settings_saved');

export const updateFees = async (req: Request, res: Response) =>
  successResponse(res, await settingsService.updateFees(req.params.id as string, req.body, currentUser(req).organization_id), 'messages.provider_fees_saved');
