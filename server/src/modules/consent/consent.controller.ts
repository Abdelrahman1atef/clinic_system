import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import * as consentService from './consent.service';

const actorOf = (req: Request): consentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): consentService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

export const getConsent = async (req: Request, res: Response) =>
  successResponse(res, await consentService.getConsent(req.params.id as string, currentUser(req).organization_id));

export const updateConsent = async (req: Request, res: Response) =>
  successResponse(res, await consentService.updateConsent(req.params.id as string, req.body ?? {}, actorOf(req), requestMeta(req)), 'messages.consent_saved');
