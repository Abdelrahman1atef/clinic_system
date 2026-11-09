import type { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import * as service from './platform-tenant.service';
import * as usageService from '../usage/usage.service';
import { createdResponse, fileResponse, successResponse } from '../../utils/response';
import { validationError } from '../../shared/errors';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

const DAY_MS = 24 * 60 * 60 * 1000;

export const overview = async (_req: Request, res: Response) => successResponse(res, await service.overview());

/** `GET /tenants`: the JSON page, or `format=csv` (the permission `tenants:export` is checked by the route). */
export const listTenants = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as service.ListQuery & { format?: string };
  if (q.format === 'csv') {
    setAuditContext(res, { action: 'tenant.export', changes: { format: 'csv' } });
    const buffer = await service.exportCsv(q, req.t);
    return fileResponse(res, { stream: Readable.from(buffer), size: buffer.length, mimeType: 'text/csv; charset=utf-8', fileName: 'clinics.csv' });
  }
  return successResponse(res, await service.list(q));
};

export const getTenant = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.detail(id));
};

export const getStaff = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.staff(id));
};

export const getBranches = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.branches(id));
};

export const getFeatures = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.features(id));
};

export const getUsage = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const q = matchedData(req, { locations: ['query'] }) as { from?: string; to?: string };
  const today = usageService.utcDay(new Date());
  const to = q.to ? usageService.parseDay(q.to) : today;
  const from = q.from ? usageService.parseDay(q.from) : to ? new Date(to.getTime() - 29 * DAY_MS) : null;
  if (!from) throw validationError([{ field: 'from', key: 'validation.invalid_value' }]);
  if (!to) throw validationError([{ field: 'to', key: 'validation.invalid_value' }]);
  if (from > to) throw validationError([{ field: 'from', key: 'validation.invalid_value' }]);
  if ((to.getTime() - from.getTime()) / DAY_MS >= usageService.MAX_RANGE_DAYS) throw validationError([{ field: 'to', key: 'validation.invalid_value' }]);
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.usage(id, from, to));
};

export const getStatusHistory = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.statusHistory(id));
};

export const getAuditLogs = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const q = matchedData(req, { locations: ['query'] }) as { page?: number };
  setAuditContext(res, { organization_id: id });
  return successResponse(res, await service.auditLogs(id, q.page));
};

/** `POST /tenants/:id/{suspend|reactivate|cancel}`: one controller, the action named by the route. */
export const lifecycle = (action: service.LifecycleAction) => async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const admin = currentAdmin(req);
  setAuditContext(res, { organization_id: id });
  const result = await service.changeStatus(id, action, String(req.body.reason).trim(), { id: admin.id, role: admin.role });
  return successResponse(res, result, `messages.tenant_${action}`);
};

/** `PUT /tenants/:id/plan`: assigns a plan with a reason. */
export const assignPlan = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const result = await service.changePlan(id, String(req.body.plan_id), String(req.body.reason).trim(), { id: currentAdmin(req).id });
  return successResponse(res, result, 'messages.tenant_plan_changed');
};

/** `POST /tenants/:id/extend-trial`: `{ days | ends_at, reason }`. */
export const extendTrial = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const body = req.body as { days?: number; ends_at?: Date; reason: string };
  const result = await service.extendTrial(id, { days: body.days, ends_at: body.ends_at }, String(body.reason).trim(), { id: currentAdmin(req).id });
  return successResponse(res, result, 'messages.tenant_trial_extended');
};

/** `POST /tenants/:id/activate`: `{ plan_id, reason }`. */
export const activate = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  setAuditContext(res, { organization_id: id });
  const result = await service.activate(id, String(req.body.plan_id), String(req.body.reason).trim(), { id: currentAdmin(req).id });
  return successResponse(res, result, 'messages.tenant_activated');
};

/** `POST /tenants`: creates the clinic complete and e-mails its Owner a set-password link. */
export const create = async (req: Request, res: Response) => {
  const admin = currentAdmin(req);
  const result = await service.provisionTenant(req.body, { id: admin.id, role: admin.role });
  setAuditContext(res, { organization_id: result.tenant.tenant.id, target_id: result.tenant.tenant.id });
  return createdResponse(res, result, 'messages.tenant_created');
};
