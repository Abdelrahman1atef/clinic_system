import type { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import * as service from './platform-audit.service';
import { fileResponse, successResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';

const listQuery = (req: Request): service.ListQuery => {
  // Sanitised values (dates, integers) come from matchedData: Express 5's req.query is read-only.
  const q = matchedData(req, { locations: ['query'] }) as Record<string, unknown>;
  return {
    admin: q.admin as string | undefined,
    organization: q.organization as string | undefined,
    action: q.action as string | undefined,
    outcome: q.outcome as service.ListQuery['outcome'],
    from: q.from as Date | undefined,
    to: q.to as Date | undefined,
    page: q.page as number | undefined,
    page_size: q.page_size as number | undefined,
  };
};

/** `GET /audit-logs`: the JSON page, or (`format=csv`, owners, step-up) the file — recorded as `audit.export`. */
export const listAuditLogs = async (req: Request, res: Response) => {
  const admin = currentAdmin(req);
  if (req.query.format === 'csv') {
    service.setAuditContext(res, { action: 'audit.export', changes: { format: 'csv' } });
    const buffer = await service.exportCsv(admin, listQuery(req), req.t);
    return fileResponse(res, { stream: Readable.from(buffer), size: buffer.length, mimeType: 'text/csv; charset=utf-8', fileName: 'platform-audit-log.csv' });
  }
  return successResponse(res, await service.list(admin, listQuery(req)));
};
