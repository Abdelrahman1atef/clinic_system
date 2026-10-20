import type { Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as service from './tenant-deletion.service';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.OwnerActor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id };
};

/** `GET /tenant-deletion` — the open deletion (or null), the address name and whether an export was downloaded. */
export const get = async (req: Request, res: Response) => successResponse(res, await service.forOwner(actorOf(req)));

/** `POST /tenant-deletion/confirm` — the Owner confirms a scheduled deletion. */
export const confirm = async (req: Request, res: Response) =>
  successResponse(res, await service.confirm(actorOf(req), { slug: String(req.body.slug), copy: req.body.copy }, meta(req)), 'messages.deletion_confirmed');

/** `POST /tenant-deletion/withdraw` — the Owner withdraws the confirmation. */
export const withdraw = async (req: Request, res: Response) => successResponse(res, await service.withdraw(actorOf(req), meta(req)), 'messages.deletion_withdrawn');
