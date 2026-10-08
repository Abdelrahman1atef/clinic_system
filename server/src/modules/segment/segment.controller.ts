import { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, fileResponse, successResponse } from '../../utils/response';
import type { SegmentFilter } from '../../shared/segment-filters';
import * as segmentService from './segment.service';
import type { Translate } from './segment.export';

const actorOf = (req: Request): segmentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

/** 024 US1 — `POST /segments/preview`: the filter was validated and normalised by `checkFilters`. */
export const preview = async (req: Request, res: Response) =>
  successResponse(res, await segmentService.preview(currentUser(req).organization_id, req.body.filters as SegmentFilter));

/** 024 US1 — `GET /segments/options`. */
export const options = async (req: Request, res: Response) => successResponse(res, await segmentService.options(currentUser(req).organization_id));

/** 024 US2 — `POST /segments`. */
export const create = async (req: Request, res: Response) =>
  createdResponse(res, await segmentService.createSegment(req.body, actorOf(req)), 'messages.segment_saved');

/** 024 US2 — `GET /segments`. */
export const list = async (req: Request, res: Response) =>
  successResponse(res, await segmentService.listSegments(currentUser(req).organization_id, queryOf<segmentService.ListQuery>(req)));

/** 024 US2 — `GET /segments/:id`. */
export const get = async (req: Request, res: Response) =>
  successResponse(res, await segmentService.getSegment(req.params.id as string, currentUser(req).organization_id, queryOf<Partial<segmentService.Page>>(req)));

/** 024 US2 — `PUT /segments/:id`. */
export const update = async (req: Request, res: Response) =>
  successResponse(res, await segmentService.updateSegment(req.params.id as string, req.body, actorOf(req)), 'messages.segment_saved');

/** 024 US2 — `DELETE /segments/:id`. */
export const remove = async (req: Request, res: Response) =>
  successResponse(res, await segmentService.deleteSegment(req.params.id as string, actorOf(req)), 'messages.segment_deleted');

const requestMeta = (req: Request): segmentService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

/** The request's translator: the export's headers and labels are in the request language. */
const translatorOf = (req: Request): Translate => (req as Request & { t?: Translate }).t ?? ((key: string) => key);

/** 024 US3 — `POST /segments/:id/export`: a CSV attachment (the one file response of the module). */
export const exportCsv = async (req: Request, res: Response) => {
  const result = await segmentService.exportSegment(
    req.params.id as string, actorOf(req), { marketing_only: req.body?.marketing_only === true }, translatorOf(req), requestMeta(req)
  );
  return fileResponse(res, {
    stream: Readable.from(result.buffer),
    size: result.buffer.length,
    mimeType: 'text/csv; charset=utf-8',
    fileName: result.fileName,
  });
};
