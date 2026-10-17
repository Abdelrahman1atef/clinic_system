import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as auditService from './audit.service';
import type { AuditAction } from './audit.constants';
import { successResponse } from '../../utils/response';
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
  const result = await auditService.list(currentUser(req).organization_id, listQuery(matchedData(req, { locations: ['query'] })));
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
