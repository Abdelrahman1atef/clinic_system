import type { Request, Response } from 'express';
import { createdResponse, fileResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { pick } from '../../shared/validation';
import * as service from './data-request.service';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id };
};

/** `GET /data-requests` — the register, soonest due first (`status`, `type`, `overdue` filters). */
export const list = async (req: Request, res: Response) =>
  successResponse(res, await service.list(actorOf(req), { status: req.query.status as never, type: req.query.type as never, overdue: String(req.query.overdue) === 'true' }));

/** `GET /data-requests/:id` — one request with its history. */
export const get = async (req: Request, res: Response) => successResponse(res, await service.get(actorOf(req), String(req.params.id)));

/** `POST /data-requests` — record a request (due 30 days after receipt). */
export const create = async (req: Request, res: Response) =>
  createdResponse(res, await service.create(actorOf(req), pick(req.body, ['patient_id', 'requester_name', 'type', 'channel', 'received_at', 'notes']) as service.CreateInput, meta(req)), 'messages.data_request_created');

/** `PATCH /data-requests/:id` — status, decision reason, notes. */
export const update = async (req: Request, res: Response) =>
  successResponse(res, await service.update(actorOf(req), String(req.params.id), pick(req.body, ['status', 'decision_reason', 'notes']) as service.UpdateInput, meta(req)), 'messages.data_request_updated');

/** `POST /data-requests/:id/extend` — once, by 30 days, with a reason. */
export const extend = async (req: Request, res: Response) =>
  successResponse(res, await service.extend(actorOf(req), String(req.params.id), String(req.body.reason), meta(req)), 'messages.data_request_updated');

/** `GET /data-requests/:id/record` - the patient's whole record (an access request that names a patient), as a `.tar.gz`. */
export const record = async (req: Request, res: Response) => fileResponse(res, await service.record(actorOf(req), String(req.params.id), meta(req)));
