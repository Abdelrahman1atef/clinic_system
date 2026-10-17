import type { Request, Response } from 'express';
import * as service from './platform-settings.service';
import { successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { setAuditContext } from '../platform-audit/platform-audit.service';

export const get = async (_req: Request, res: Response) => successResponse(res, await service.get());

export const update = async (req: Request, res: Response) => {
  const { settings, before } = await service.update(currentAdmin(req).id, { passkey_required: req.body.passkey_required });
  setAuditContext(res, { target_type: 'platform_setting', target_id: 'passkey_required', changes: { before, after: settings } });
  return successResponse(res, settings, 'messages.platform_settings_updated');
};
