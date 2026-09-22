import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as waitlistService from './waitlist.service';
import type { WaitlistStatus } from './waitlist.constants';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const actorOf = (req: Request) => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const addToWaitlist = async (req: Request, res: Response) =>
  createdResponse(res, await waitlistService.addToWaitlist(req.body, actorOf(req)), 'messages.waitlist_added');

export const listWaitlist = async (req: Request, res: Response) => {
  const { branch_id, status } = matchedData(req, { locations: ['query'] }) as { branch_id?: string; status?: WaitlistStatus };
  return successResponse(res, await waitlistService.listWaitlist(actorOf(req), branch_id, status));
};

export const updateWaitlist = async (req: Request, res: Response) =>
  successResponse(res, await waitlistService.updateWaitlist(req.params.id as string, req.body, actorOf(req)), 'messages.waitlist_updated');

export const removeFromWaitlist = async (req: Request, res: Response) =>
  successResponse(res, await waitlistService.removeFromWaitlist(req.params.id as string, actorOf(req)), 'messages.waitlist_removed');
