import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import type { NotificationType } from '@prisma/client';
import * as notificationService from './notification.service';

const actorOf = (req: Request): notificationService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): notificationService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

/** Research R11: titles and bodies are written in the request's language (the i18n middleware's `req.t` / `req.language`). */
const readerOf = (req: Request): notificationService.Reader => {
  const i18n = req as Request & { t?: notificationService.Translate; language?: string };
  return {
    t: i18n.t ?? ((key: string) => key),
    language: i18n.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en',
  };
};

// Express 5 exposes req.query as a read-only getter, so the sanitised values (toInt) come from matchedData.
const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

export const listNotifications = async (req: Request, res: Response) =>
  successResponse(res, await notificationService.list(queryOf<notificationService.ListQuery>(req), actorOf(req), readerOf(req)));

export const markRead = async (req: Request, res: Response) =>
  successResponse(res, await notificationService.markRead(req.params.id as string, actorOf(req), requestMeta(req), readerOf(req)));

export const markAllRead = async (req: Request, res: Response) =>
  successResponse(res, await notificationService.markAllRead(actorOf(req), requestMeta(req)));

/** 079 WP-14 T092-03 (NOTIFY-04): what this person is told, every type in one list with the fixed ones marked. */
export const listPreferences = async (req: Request, res: Response) => {
  const { id, organization_id } = currentUser(req);
  return successResponse(res, await notificationService.listPreferences(organization_id, id));
};

export const setPreference = async (req: Request, res: Response) => {
  const { id, organization_id } = currentUser(req);
  const { enabled } = matchedData(req, { locations: ['body'] }) as { enabled: boolean };
  return successResponse(res, await notificationService.setPreference(organization_id, id, req.params.type as NotificationType, enabled));
};
