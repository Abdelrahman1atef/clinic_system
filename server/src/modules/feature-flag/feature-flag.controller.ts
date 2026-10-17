import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './feature-flag.service';
import { noContentResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

export const list = async (_req: Request, res: Response) => successResponse(res, await service.list());

export const setFlag = async (req: Request, res: Response) => {
  const input = matchedData(req, { locations: ['body'] }) as service.FlagInput;
  const { flag, changes } = await service.setFlag(req.params.key as string, input, currentAdmin(req).id);
  setAuditContext(res, { changes });
  return successResponse(res, flag, 'messages.feature_flag_updated');
};

export const setOverride = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const input = matchedData(req, { locations: ['body'] }) as service.OverrideInput;
  const { override, changes } = await service.setOverride(id, req.params.key as string, input, currentAdmin(req).id);
  setAuditContext(res, { changes });
  return successResponse(res, override, 'messages.feature_override_set');
};

export const removeOverride = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  setAuditContext(res, { changes: await service.removeOverride(id, req.params.key as string) });
  return noContentResponse(res);
};
