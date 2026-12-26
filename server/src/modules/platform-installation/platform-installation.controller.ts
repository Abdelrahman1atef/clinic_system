import type { Request, Response } from 'express';
import * as service from './platform-installation.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { setAuditContext } from '../platform-audit/platform-audit.service';

/**
 * T031-03 (079 WP-04): the console's two acts on a registration. The audit entry is set here, as every platform controller does, and the allow-list
 * in the registry keeps the identifier and the clinic - there is no key material in either request.
 */
export const register = async (req: Request, res: Response) => {
  const result = await service.register({ identifier: req.body.identifier, organizationId: req.body.organization_id }, currentAdmin(req));
  setAuditContext(res, { target_type: 'organization', target_id: result.organization_id, changes: { identifier: result.identifier } });
  return createdResponse(res, result, 'messages.installation_registered');
};

export const view = async (req: Request, res: Response) => successResponse(res, await service.view(String(req.params.id)));

export const unregister = async (req: Request, res: Response) => {
  const identifier = String(req.params.id);
  await service.unregister(identifier);
  setAuditContext(res, { target_type: 'installation', target_id: identifier, changes: { registered: false } });
  return successResponse(res, { identifier, registered: false }, 'messages.installation_unregistered');
};
