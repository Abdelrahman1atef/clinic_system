import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './announcement.service';
import { createdResponse, noContentResponse, successResponse } from '../../utils/response';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { currentUser } from '../../middleware/auth.middleware';
import * as permissionService from '../permission/permission.service';

export const list = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { active?: boolean };
  return successResponse(res, await service.list(q.active === true));
};

export const create = async (req: Request, res: Response) => {
  const row = await service.create(matchedData(req, { locations: ['body'] }) as service.AnnouncementInput, currentAdmin(req).id);
  setAuditContext(res, { target_id: row.id, changes: { severity: row.severity, audience: row.audience, starts_at: row.starts_at, ends_at: row.ends_at } });
  return createdResponse(res, row, 'messages.announcement_created');
};

export const update = async (req: Request, res: Response) => {
  const patch = matchedData(req, { locations: ['body'] }) as service.AnnouncementPatch;
  setAuditContext(res, { changes: { fields: Object.keys(patch) } });
  return successResponse(res, await service.update(req.params.id as string, patch), 'messages.announcement_updated');
};

export const end = async (req: Request, res: Response) => successResponse(res, await service.end(req.params.id as string), 'messages.announcement_ended');

/** The language the i18n middleware resolved for this request (`Accept-Language`). */
export const languageOf = (req: Request): service.Language => ((req as Request & { language?: string }).language?.toLowerCase().startsWith('ar') ? 'ar' : 'en');

/** `POST /announcements/:id/dismiss` (clinic app): any signed-in user, for themselves only. */
export const dismiss = async (req: Request, res: Response) => {
  const user = currentUser(req);
  await service.dismiss(req.params.id as string, { id: user.id, organization_id: user.organization_id, language: languageOf(req), roles: await permissionService.rolesOfUser(user.id) });
  return noContentResponse(res);
};
