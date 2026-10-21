import type { Request, Response } from 'express';
import { acceptedResponse, createdResponse, successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import * as service from './platform-lifecycle.service';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const tenantOf = (req: Request) => String(req.params.id);

/** `GET /platform/tenants/:id/data` — the *Data* tab. */
export const data = async (req: Request, res: Response) => successResponse(res, await service.dataOf(tenantOf(req)));

/** `POST /platform/tenants/:id/exports` — a whole-clinic export for the clinic's Owners (they get the link). */
export const requestExport = async (req: Request, res: Response) => {
  const result = await service.requestExport(tenantOf(req), currentAdmin(req).id, meta(req));
  setAuditContext(res, { target_id: result.id, changes: { export_id: result.id } });
  return acceptedResponse(res, result, 'messages.tenant_export_queued');
};

/** `POST /platform/tenants/:id/deletion` — schedule the deletion of a cancelled clinic. */
export const scheduleDeletion = async (req: Request, res: Response) => {
  const input = { scheduled_for: String(req.body.scheduled_for), reason: String(req.body.reason) };
  const result = await service.scheduleDeletion(tenantOf(req), input, currentAdmin(req).id, meta(req));
  setAuditContext(res, { target_id: result?.id ?? null, reason: input.reason, changes: { scheduled_for: input.scheduled_for } });
  return createdResponse(res, result, 'messages.deletion_scheduled');
};

/** `DELETE /platform/tenants/:id/deletion` — cancel it (until it runs). */
export const cancelDeletion = async (req: Request, res: Response) => {
  const reason = String(req.body.reason);
  const result = await service.cancelDeletion(tenantOf(req), reason, currentAdmin(req).id, meta(req));
  setAuditContext(res, { target_id: result?.id ?? null, reason });
  return successResponse(res, result, 'messages.deletion_cancelled');
};

/** `POST /platform/tenants/:id/domains/:domainId/disable` — stop serving a custom domain. */
export const disableDomain = async (req: Request, res: Response) => {
  const reason = String(req.body.reason);
  const result = await service.disableDomain(tenantOf(req), String(req.params.domainId), currentAdmin(req).id, meta(req));
  setAuditContext(res, { reason, changes: { host: result.host } });
  return successResponse(res, result, 'messages.domain_disabled');
};

/** `GET /platform/restore-drills` — the drills, the last successful one and whether one is due. */
export const drills = async (_req: Request, res: Response) => successResponse(res, await service.drills());

/** `POST /platform/restore-drills` — record a drill. */
export const recordDrill = async (req: Request, res: Response) => {
  const result = await service.recordDrill(req.body, currentAdmin(req).id);
  setAuditContext(res, { target_id: result.id, changes: { performed_on: result.performed_on, result: result.result, duration_minutes: result.duration_minutes } });
  return createdResponse(res, result, 'messages.restore_drill_recorded');
};
