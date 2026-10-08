import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission, type PermissionRequest } from '../../middleware/role.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import { pick } from '../../shared/validation';
import * as messageService from './message.service';
import { COMPOSE_FIELDS } from './message.constants';

const actorOf = (req: Request): messageService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): messageService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

const composeOf = (req: Request) => pick((req.body ?? {}) as Record<string, unknown>, COMPOSE_FIELDS) as unknown as messageService.ComposeInput;

export const preview = async (req: Request, res: Response) => successResponse(res, await messageService.preview(composeOf(req), actorOf(req)));

export const send = async (req: Request, res: Response) =>
  createdResponse(res, await messageService.send(composeOf(req), actorOf(req), requestMeta(req)), 'message.queued');

/** The scope of the Messages Read grant (research R10: a doctor's `summary` reads own patients only). */
const scopeOf = (req: Request): messageService.Scope => resolvedPermission(req as PermissionRequest)?.scope ?? 'all';

export const patientMessages = async (req: Request, res: Response) => {
  const skip = Number(req.query.skip ?? 0);
  const take = Number(req.query.take ?? 25);
  return successResponse(res, await messageService.patientMessages(req.params.id as string, actorOf(req), scopeOf(req), skip, take));
};

// Express 5 exposes req.query as a read-only getter, so the sanitised values (toBoolean / toInt) come from matchedData.
const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

export const listMessages = async (req: Request, res: Response) =>
  successResponse(res, await messageService.listMessages(queryOf<messageService.ListQuery>(req), actorOf(req), scopeOf(req)));

export const resend = async (req: Request, res: Response) =>
  createdResponse(res, await messageService.resend(req.params.id as string, actorOf(req), requestMeta(req)), 'message.queued');
