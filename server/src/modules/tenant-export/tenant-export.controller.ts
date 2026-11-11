import type { Request, Response } from 'express';
import { acceptedResponse, fileResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as service from './tenant-export.service';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.ExportActor => {
  const user = currentUser(req);
  return { organization_id: user.organization_id, branch_id: user.branch_id, user_id: user.id, session_id: user.ses ?? null };
};

/** `GET /tenant-exports` — the clinic's exports (Tenant Data Export — Owner). */
export const list = async (req: Request, res: Response) => successResponse(res, await service.list(currentUser(req).organization_id));

/** `POST /tenant-exports` — queue a whole-clinic export (202). */
export const request = async (req: Request, res: Response) => acceptedResponse(res, await service.requestExport(actorOf(req), meta(req)), 'messages.tenant_export_queued');

/** `POST /tenant-exports/:id/download-link` — a single-use URL valid 5 minutes. */
export const downloadLink = async (req: Request, res: Response) => successResponse(res, await service.downloadLink(actorOf(req), String(req.params.id)));

/** `GET /tenant-exports/download?token=` — the archive itself (the token is the only credential, used once). */
export const download = async (req: Request, res: Response) => {
  const file = await service.download(String(req.query.token), meta(req));
  return fileResponse(res, { stream: file.stream, size: file.size, mimeType: 'application/gzip', fileName: file.fileName });
};
