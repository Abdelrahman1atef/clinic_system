import type { Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as service from './tenant-address.service';

const actorOf = (req: Request): service.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id };
};

/** `GET /organization/address` — the address name, the clinic's address, former names and when it can change. */
export const get = async (req: Request, res: Response) => successResponse(res, await service.get(actorOf(req)));

/** `PUT /organization/address` — a new address name (once a day). */
export const change = async (req: Request, res: Response) =>
  successResponse(res, await service.change(actorOf(req), String(req.body.slug), { ip_address: clientIp(req), user_agent: userAgent(req) }), 'messages.address_updated');
