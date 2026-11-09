import { Request, Response } from 'express';
import { Readable } from 'stream';
import { matchedData } from 'express-validator';
import * as auditService from './audit.service';
import type { AuditAction } from './audit.constants';
import { fileResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

type Query = Record<string, unknown>;

// Express 5 exposes req.query as a read-only getter, so sanitised (toInt/toDate) values are read via matchedData.
const listQuery = (q: Query): auditService.ListQuery => ({
  entity_type: q.entity_type as string | undefined,
  action: q.action as AuditAction | undefined,
  user_id: q.user_id as string | undefined,
  support_session: q.support_session as string | undefined,
  from: q.from as Date | undefined,
  to: q.to as Date | undefined,
  skip: q.skip as number | undefined,
  take: q.take as number | undefined,
});

export const listAuditLogs = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const query = matchedData(req, { locations: ['query'] });
  // 062 FR-031: the same filters as a CSV file (at most 10,000 entries), recorded as an `export` of the audit log
  if (query.format === 'csv') {
    const { file, rows } = await auditService.exportCsv(user.organization_id, listQuery(query), req.t);
    void auditService.record({
      organization_id: user.organization_id,
      branch_id: user.branch_id,
      user_id: user.id,
      action: 'export',
      entity_type: 'audit_log',
      entity_id: user.organization_id,
      description: 'export audit_log (csv)',
      changes: { format: { before: null, after: 'csv' }, row_count: { before: null, after: rows } },
      ip_address: req.ip ?? null,
    });
    return fileResponse(res, { stream: Readable.from(file), size: file.length, mimeType: 'text/csv; charset=utf-8', fileName: `audit-log-${new Date().toISOString().slice(0, 10)}.csv` });
  }
  const result = await auditService.list(user.organization_id, listQuery(query));
  return successResponse(res, result);
};

export const listEntityLogs = async (req: Request, res: Response) => {
  const result = await auditService.listForEntity(
    currentUser(req).organization_id,
    req.params.type as string,
    req.params.id as string,
    listQuery(matchedData(req, { locations: ['query'] }))
  );
  return successResponse(res, result);
};

export const listUserLogs = async (req: Request, res: Response) => {
  const result = await auditService.listForUser(currentUser(req).organization_id, req.params.id as string, listQuery(matchedData(req, { locations: ['query'] })));
  return successResponse(res, result);
};
