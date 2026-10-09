import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import * as consentService from './consent.service';

const actorOf = (req: Request): consentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): consentService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

export const getConsent = async (req: Request, res: Response) =>
  successResponse(res, await consentService.getConsent(req.params.id as string, currentUser(req).organization_id));

export const updateConsent = async (req: Request, res: Response) =>
  successResponse(res, await consentService.updateConsent(req.params.id as string, req.body ?? {}, actorOf(req), requestMeta(req)), 'messages.consent_saved');
