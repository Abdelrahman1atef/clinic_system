import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as templateService from './message-template.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import type { PermissionRequest } from '../../middleware/role.middleware';

const actorOf = (req: Request): templateService.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id };
};

/** The any-of gate lists what matched: Message Templates Write holders may also list inactive templates. */
const canManage = (req: Request) =>
  ((req as PermissionRequest).permissions ?? []).some((p) => p.resource === 'message_templates' && p.action === 'write');

export const listTemplates = async (req: Request, res: Response) => {
  const query = matchedData(req, { locations: ['query'] }) as templateService.ListQuery;
  return successResponse(res, await templateService.listTemplates(actorOf(req).organization_id, query, canManage(req)));
};

export const getTemplate = async (req: Request, res: Response) =>
  successResponse(res, await templateService.getTemplate(req.params.id as string, actorOf(req).organization_id));

export const createTemplate = async (req: Request, res: Response) =>
  createdResponse(res, await templateService.createTemplate(req.body, actorOf(req)), 'messages.message_template_saved');

export const updateTemplate = async (req: Request, res: Response) =>
  successResponse(res, await templateService.updateTemplate(req.params.id as string, req.body, actorOf(req)), 'messages.message_template_saved');
