import type { NextFunction, Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import * as campaignService from './campaign.service';

const actorOf = (req: Request): campaignService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): campaignService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

const inputOf = (req: Request) => campaignService.inputOf((req.body ?? {}) as Record<string, unknown>);

/** contracts/endpoints.md: 404 `segment.not_found` comes before the body's 422 — checked between the two validations. */
export const requireSegment = async (req: Request, _res: Response, next: NextFunction) => {
  await campaignService.assertSegment(req.params.id as string, currentUser(req).organization_id);
  next();
};

/** 024 US4 — `POST /segments/:id/send-message/preview`: the dry run. */
export const preview = async (req: Request, res: Response) =>
  successResponse(res, await campaignService.planCampaign(req.params.id as string, inputOf(req), actorOf(req)));

/** 024 US4 — `POST /segments/:id/send-message`: the campaign, scheduled. */
export const create = async (req: Request, res: Response) =>
  createdResponse(res, await campaignService.createCampaign(req.params.id as string, inputOf(req), actorOf(req), requestMeta(req)), 'campaign.created');

// Express 5 exposes req.query as a read-only getter, so the sanitised values (toInt) come from matchedData.
const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

/** 024 US5 — `GET /campaigns`: newest first, each with its messages by status. */
export const list = async (req: Request, res: Response) =>
  successResponse(res, await campaignService.listCampaigns(currentUser(req).organization_id, queryOf<campaignService.ListQuery>(req)));

/** 024 US5 — `GET /campaigns/:id`. */
export const get = async (req: Request, res: Response) =>
  successResponse(res, await campaignService.getCampaign(req.params.id as string, currentUser(req).organization_id));

/** 024 US5 — `GET /campaigns/:id/recipients`. */
export const recipients = async (req: Request, res: Response) =>
  successResponse(
    res,
    await campaignService.listRecipients(req.params.id as string, currentUser(req).organization_id, queryOf<campaignService.RecipientQuery>(req))
  );

/** 024 US5 — `POST /campaigns/:id/cancel`. */
export const cancel = async (req: Request, res: Response) =>
  successResponse(res, await campaignService.cancelCampaign(req.params.id as string, actorOf(req)), 'campaign.cancelled');
