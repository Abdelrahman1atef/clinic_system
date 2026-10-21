import type { Request, Response } from 'express';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as service from './tenant-domain.service';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id };
};

/** `GET /domains` — the clinic's custom domains with their state and the DNS records to create. */
export const list = async (req: Request, res: Response) => successResponse(res, await service.list(actorOf(req)));

/** `POST /domains` — add a host (needs the custom-domains module). */
export const add = async (req: Request, res: Response) => createdResponse(res, await service.add(actorOf(req), String(req.body.host), meta(req)), 'messages.domain_added');

/** `POST /domains/:id/verify` — look for the TXT record now. */
export const verify = async (req: Request, res: Response) => successResponse(res, await service.verify(actorOf(req), String(req.params.id), meta(req)), 'messages.domain_verified');

/** `DELETE /domains/:id` — stop using a host. */
export const remove = async (req: Request, res: Response) => successResponse(res, await service.remove(actorOf(req), String(req.params.id), meta(req)), 'messages.domain_removed');
