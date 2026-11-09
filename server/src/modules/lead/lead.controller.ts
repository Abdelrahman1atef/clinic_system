import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { Readable } from 'stream';
import * as service from './lead.service';
import * as demandService from './lead.demand';
import * as funnelService from './lead.funnel';
import { createdResponse, fileResponse, noContentResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { pick } from '../../shared/validation';

const bodyOf = <T>(req: Request) => matchedData(req, { locations: ['body'] }) as T;

/** `GET /leads`: the JSON page, or `format=csv` (`leads:export` is checked by the route; recorded as `lead.export`). */
export const list = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as service.ListQuery & { format?: string };
  const admin = currentAdmin(req);
  if (q.format === 'csv') {
    setAuditContext(res, { action: 'lead.export', changes: { format: 'csv' } });
    const buffer = await service.exportCsv(q, admin.id, req.t);
    return fileResponse(res, { stream: Readable.from(buffer), size: buffer.length, mimeType: 'text/csv; charset=utf-8', fileName: 'leads.csv' });
  }
  return successResponse(res, await service.list(q, admin.id));
};

export const match = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { email?: string; phone?: string; country?: string };
  return successResponse(res, await service.match(q.email, q.phone, q.country));
};

export const due = async (_req: Request, res: Response) => successResponse(res, await service.dueForAnonymisation());

export const get = async (req: Request, res: Response) => successResponse(res, await service.detail(req.params.id as string));

export const create = async (req: Request, res: Response) => {
  const { lead, matched } = await service.submit(bodyOf<service.SubmitInput>(req), currentAdmin(req).id);
  setAuditContext(res, { target_id: lead.id, changes: { source: lead.source, matched } });
  return createdResponse(res, { lead, matched }, matched ? 'messages.lead_matched' : 'messages.lead_created');
};

const UPDATE_KEYS = [
  'name', 'clinic_name', 'role', 'city', 'country', 'phone', 'email', 'language', 'specialty_id', 'requested_specialty_text', 'plan_interest', 'branches',
  'staff_size', 'notes', 'assigned_to', 'status', 'lost_reason', 'withdraw_consent',
] as const;

/** A null in the body clears a field, so the update takes the body's own keys (already validated) rather than `matchedData`. */
export const update = async (req: Request, res: Response) => {
  const input = pick(req.body as Record<string, unknown>, UPDATE_KEYS) as service.UpdateInput;
  setAuditContext(res, { changes: { fields: Object.keys(input).filter((key) => key !== 'notes') } });
  return successResponse(res, await service.update(req.params.id as string, input, currentAdmin(req).id), 'messages.lead_updated');
};

export const addEvent = async (req: Request, res: Response) => {
  const input = bodyOf<{ kind: 'note' | 'call'; text: string }>(req);
  return createdResponse(res, await service.addNote(req.params.id as string, input.kind, input.text, currentAdmin(req).id), 'messages.lead_event_added');
};

export const addRequest = async (req: Request, res: Response) => {
  const { request, repeat } = await service.addRequest(req.params.id as string, bodyOf<service.RequestInput>(req), currentAdmin(req).id);
  return repeat ? successResponse(res, { request, repeat }, 'messages.lead_request_repeat') : createdResponse(res, { request, repeat }, 'messages.lead_request_added');
};

export const addDemo = async (req: Request, res: Response) =>
  createdResponse(res, await service.addDemo(req.params.id as string, bodyOf<service.DemoInput>(req), currentAdmin(req).id), 'messages.lead_demo_added');

export const updateDemo = async (req: Request, res: Response) =>
  successResponse(res, await service.updateDemo(req.params.id as string, bodyOf<{ status: Parameters<typeof service.updateDemo>[1]['status']; scheduled_at?: Date | null }>(req), currentAdmin(req).id), 'messages.lead_demo_updated');

export const merge = async (req: Request, res: Response) => {
  const { other_id } = bodyOf<{ other_id: string }>(req);
  setAuditContext(res, { changes: { merged_lead_id: other_id } });
  return successResponse(res, await service.merge(req.params.id as string, other_id, currentAdmin(req).id), 'messages.lead_merged');
};

export const erase = async (req: Request, res: Response) => {
  await service.erase(req.params.id as string, currentAdmin(req).id);
  return noContentResponse(res);
};

export const notifyRequesters = async (req: Request, res: Response) => {
  const result = await service.notifyRequesters(req.params.id as string, currentAdmin(req).id);
  setAuditContext(res, { changes: { sent: result.sent } });
  return successResponse(res, result, 'messages.specialty_requesters_notified');
};

export const demand = async (req: Request, res: Response) =>
  successResponse(res, await demandService.demand(matchedData(req, { locations: ['query'] }) as demandService.DemandQuery));

export const funnel = async (req: Request, res: Response) =>
  successResponse(res, await funnelService.funnel(matchedData(req, { locations: ['query'] }) as funnelService.FunnelQuery));

export const mapRequest = async (req: Request, res: Response) => {
  const { specialty_id } = bodyOf<{ specialty_id: string }>(req);
  setAuditContext(res, { changes: { specialty_id } });
  return successResponse(res, await demandService.mapRequest(req.params.id as string, specialty_id, currentAdmin(req).id), 'messages.lead_request_mapped');
};
