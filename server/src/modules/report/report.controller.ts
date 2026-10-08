import { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { fileResponse, successResponse } from '../../utils/response';
import type { ReportScope } from './report.constants';
import type { Actor, ReportOutput, ReportQuery, RequestIo, RequestMeta, Translate } from './report.service';

/**
 * 025 (MVP v1.20 §15; research R1, R5, R8): the `/reports` controllers — the caller, their Reports Read scope, the
 * validated query; JSON answers through `successResponse`, CSV files through `fileResponse`. Each route's handler is a
 * service function wrapped by {@link reportHandler}.
 */

export const actorOf = (req: Request): Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/**
 * The grant's scope as a report scope (rule 3): Owner/Admin `all`, the accountant's (c) `financial`, the doctor's (b)
 * `summary`. Reports Read carries no other qualifier; anything unexpected reads as the narrowest (`summary`).
 */
export const scopeOf = (req: Request): ReportScope => {
  const scope = resolvedPermission(req)?.scope;
  if (scope === 'all') return 'all';
  if (scope === 'financial') return 'financial';
  return 'summary';
};

const queryOf = (req: Request): ReportQuery => matchedData(req, { locations: ['query'] }) as ReportQuery;

const requestMeta = (req: Request): RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

/** The request's translator: CSV headers and labels are in the request language (`Accept-Language`). */
const translatorOf = (req: Request): Translate => (req as Request & { t?: Translate }).t ?? ((key: string) => key);

/** The request language as i18next detected it (`Accept-Language`, else `?lng`); English when it is not Arabic. */
const languageOf = (req: Request): 'en' | 'ar' => ((req as Request & { language?: string }).language?.startsWith('ar') ? 'ar' : 'en');

/** Sends a report answer: the JSON envelope, or the CSV file (`text/csv`, UTF-8 with a byte-order mark). */
export const sendReport = (res: Response, output: ReportOutput) => {
  if (output.kind === 'csv') {
    return fileResponse(res, {
      stream: Readable.from(output.buffer),
      size: output.buffer.length,
      mimeType: 'text/csv; charset=utf-8',
      fileName: output.fileName,
    });
  }
  return successResponse(res, output.data);
};

export type ReportHandler = (query: ReportQuery, actor: Actor, scope: ReportScope, io: RequestIo) => Promise<ReportOutput>;

/** An Express handler for a report service function. */
export const reportHandler = (handler: ReportHandler) => async (req: Request, res: Response) =>
  sendReport(res, await handler(queryOf(req), actorOf(req), scopeOf(req), { t: translatorOf(req), language: languageOf(req), meta: requestMeta(req) }));
