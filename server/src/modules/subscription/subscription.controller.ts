import type { Request, Response } from 'express';
import * as service from './subscription.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import type { Cycle } from '../../shared/subscription-math';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request) => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id };
};
const choiceOf = (req: Request) => ({ plan_id: String(req.body.plan_id), cycle: req.body.cycle as Cycle });

/** `GET /subscription` (Subscription Read — Owner). */
export const overview = async (req: Request, res: Response) => successResponse(res, await service.overview(actorOf(req)));

/** `POST /subscription/checkout` — subscribe by card on the gateway's page. */
export const checkout = async (req: Request, res: Response) => successResponse(res, await service.checkout(actorOf(req), choiceOf(req), meta(req)));

/** `POST /subscription/pay` — pay the open invoice of a past-due or unpaid subscription. */
export const pay = async (req: Request, res: Response) => successResponse(res, await service.pay(actorOf(req), meta(req)));

/** `GET /subscription/payments/:id` — what the return page polls. */
export const paymentStatus = async (req: Request, res: Response) => successResponse(res, await service.paymentStatus(actorOf(req), String(req.params.id)));

export const previewChange = async (req: Request, res: Response) => successResponse(res, await service.previewChange(actorOf(req), choiceOf(req)));

export const change = async (req: Request, res: Response) => successResponse(res, await service.change(actorOf(req), choiceOf(req), meta(req)), 'messages.subscription_updated');

export const unschedule = async (req: Request, res: Response) => successResponse(res, await service.unschedule(actorOf(req), meta(req)), 'messages.subscription_updated');

export const cancel = async (req: Request, res: Response) => successResponse(res, await service.setCancel(actorOf(req), true, meta(req)), 'messages.subscription_cancel_scheduled');

export const resume = async (req: Request, res: Response) => successResponse(res, await service.setCancel(actorOf(req), false, meta(req)), 'messages.subscription_resumed');

/** `POST /subscription/card` — save a new card on the gateway's page. */
export const cardSetup = async (req: Request, res: Response) => successResponse(res, await service.cardSetup(actorOf(req), meta(req)));

/** `GET /subscription/invoices/:id` — the tax invoice for the PDF. */
export const invoice = async (req: Request, res: Response) => successResponse(res, await service.invoiceForPdf(actorOf(req), String(req.params.id)));
