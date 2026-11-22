import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import * as service from './staff-chat.service';

const actor = (req: Request) => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id, ip_address: clientIp(req), user_agent: userAgent(req) };
};

export const settings = async (req: Request, res: Response) => successResponse(res, await service.settings(actor(req)));
export const setClinic = async (req: Request, res: Response) => {
  const { enabled } = matchedData<{ enabled: boolean }>(req);
  return successResponse(res, await service.setClinic(actor(req), enabled));
};

export const setMember = async (req: Request, res: Response) => {
  const { id, enabled } = matchedData<{ id: string; enabled: boolean }>(req);
  return successResponse(res, await service.setMember(actor(req), id, enabled));
};

export const contacts = async (req: Request, res: Response) => successResponse(res, await service.contacts(actor(req)));
export const conversations = async (req: Request, res: Response) => {
  const { skip = 0, take = 50 } = matchedData<{ skip?: number; take?: number }>(req);
  return successResponse(res, await service.conversations(actor(req), skip, take));
};

export const open = async (req: Request, res: Response) => {
  const { member_id } = matchedData<{ member_id: string }>(req);
  return createdResponse(res, await service.open(actor(req), member_id));
};

export const messages = async (req: Request, res: Response) => {
  const { id, take = 50, before } = matchedData<{ id: string; take?: number; before?: string }>(req);
  return successResponse(res, await service.messages(actor(req), id, take, before));
};

export const send = async (req: Request, res: Response) => {
  const { id, ...payload } = matchedData<service.SendInput & { id: string }>(req);
  return createdResponse(res, await service.send(actor(req), id, payload));
};

export const read = async (req: Request, res: Response) => {
  const { id, message_id } = matchedData<{ id: string; message_id: string }>(req);
  return successResponse(res, await service.markRead(actor(req), id, message_id));
};
