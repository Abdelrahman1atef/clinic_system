import type { Request, Response } from 'express';
import type { MessageChannel } from '@prisma/client';
import * as service from './channel.service';
import * as repository from './channel.repository';
import * as auditService from '../audit/audit.service';
import { clientIp, userAgent } from '../../shared/request-meta';
import { successResponse } from '../../utils/response';
import { notFound } from '../../shared/errors';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentUser } from '../../middleware/auth.middleware';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

const orgOf = async (req: Request, res: Response): Promise<string> => {
  const id = req.params.id as string;
  if ((await repository.organizationName(id)) === null) throw notFound('errors.organization_not_found');
  setAuditContext(res, { organization_id: id });
  return id;
};

const channelOf = (req: Request) => req.params.channel as MessageChannel;

// ---- the operator console --------------------------------------------------------------------------------------------

export const list = async (req: Request, res: Response) => successResponse(res, await service.listForOrganization(await orgOf(req, res)));

export const save = async (req: Request, res: Response) => {
  const id = await orgOf(req, res);
  const channel = channelOf(req);
  setAuditContext(res, { changes: { channel, provider: req.body.provider } });
  return successResponse(res, await service.saveCredentials(id, channel, req.body, currentAdmin(req).id), 'messages.channel_saved');
};

/** 044 (audit MSG-01): the webhook address of a manually connected number, shown again (channels:write, step-up). */
export const whatsappWebhook = async (req: Request, res: Response) => {
  const id = await orgOf(req, res);
  if (channelOf(req) !== 'whatsapp') throw notFound('errors.channel_webhook_not_found');
  return successResponse(res, await service.whatsappWebhook(id));
};

export const verify = async (req: Request, res: Response) => {
  const id = await orgOf(req, res);
  return successResponse(res, await service.verify(id, channelOf(req), currentAdmin(req).id), 'messages.channel_verified');
};

export const disable = async (req: Request, res: Response) => {
  const id = await orgOf(req, res);
  return successResponse(res, await service.disable(id, channelOf(req), currentAdmin(req).id), 'messages.channel_disabled');
};

export const platformDefault = async (req: Request, res: Response) => {
  const id = await orgOf(req, res);
  return successResponse(res, await service.setPlatformDefault(id, channelOf(req), req.body.enabled === true, currentAdmin(req).id), 'messages.channel_updated');
};

// ---- the clinic's own page -------------------------------------------------------------------------------------------

export const clinicChannels = async (req: Request, res: Response) => successResponse(res, await service.channelsForClinic(currentUser(req).organization_id));

export const connectWhatsApp = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const result = await service.connectWhatsApp(user.organization_id, req.body, user.id);
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'update',
    entity_type: 'communication_settings',
    entity_id: user.organization_id,
    description: auditService.describe('update', 'communication_settings', user.organization_id),
    changes: { whatsapp_channel: { before: null, after: `connected ${result.sender ?? ''}`.trim() } },
    ip_address: clientIp(req),
    user_agent: userAgent(req),
  });
  return successResponse(res, result, 'messages.channel_connected');
};

