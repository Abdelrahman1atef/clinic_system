import { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { acceptedResponse, createdResponse, fileResponse, successResponse } from '../../utils/response';
import * as service from './patient-import.service';

type Translate = (key: string, options?: Record<string, unknown>) => string;
const translatorOf = (req: Request): Translate => (req as Request & { t?: Translate }).t ?? ((key: string) => key);

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id } = currentUser(req);
  return { id, organization_id };
};

/** 026 US5 — `GET /patient-imports`. */
export const list = async (req: Request, res: Response) => {
  const { skip, take } = matchedData(req, { locations: ['query'] }) as { skip?: number; take?: number };
  successResponse(res, await service.list(currentUser(req).organization_id, skip, take));
};

/** 026 US5 — `POST /patient-imports`. */
export const preview = async (req: Request, res: Response) =>
  createdResponse(res, await service.previewImport(req.body as service.PreviewInput, actorOf(req)));

/** 026 US5 — `GET /patient-imports/:id`. */
export const get = async (req: Request, res: Response) =>
  successResponse(res, await service.get(req.params.id as string, currentUser(req).organization_id));

/** 026 US5 — `GET /patient-imports/:id/rows`. */
export const rows = async (req: Request, res: Response) => {
  const { group, skip, take, format } = matchedData(req, { locations: ['query'] }) as { group: service.RowGroup; skip?: number; take?: number; format?: string };
  const organization_id = currentUser(req).organization_id;
  if (format === 'csv') {
    const buffer = await service.refusedRowsCsv(req.params.id as string, organization_id, translatorOf(req));
    return fileResponse(res, { stream: Readable.from(buffer), size: buffer.length, mimeType: 'text/csv; charset=utf-8', fileName: 'refused-rows.csv' });
  }
  return successResponse(res, await service.rowsOf(req.params.id as string, organization_id, group, skip ?? 0, take ?? 50));
};

/** 026 US5 — `POST /patient-imports/:id/apply`. */
export const apply = async (req: Request, res: Response) => {
  const include_rows = Array.isArray(req.body?.include_rows) ? (req.body.include_rows as number[]) : [];
  acceptedResponse(res, await service.apply(req.params.id as string, currentUser(req).organization_id, actorOf(req), include_rows));
};

/** 026 US5 — `POST /patient-imports/:id/discard`. */
export const discard = async (req: Request, res: Response) =>
  successResponse(res, await service.discard(req.params.id as string, currentUser(req).organization_id));

/** 026 US5 — `POST /patient-imports/:id/undo`. */
export const undo = async (req: Request, res: Response) =>
  successResponse(res, await service.undo(req.params.id as string, currentUser(req).organization_id, actorOf(req)));
