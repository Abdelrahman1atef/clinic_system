import type { Response } from 'express';
import { Readable } from 'node:stream';
import { matchedData } from 'express-validator';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { allowedBranchIds } from '../branch/branch.service';
import { forbidden, notFound } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { fileResponse, successResponse } from '../../utils/response';
import { recordWithin } from '../audit/audit.service';
import { financialStatement } from './financial-reports.service';

type Query = { kind: string; from?: string; through: string; branch_id?: string; format?: 'json'|'csv' };
export async function getFinancialStatement(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const query = matchedData<Query>(req, { locations: ['query', 'params'] });
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const authorizedBranches = allowedBranchIds();
  if (query.branch_id && authorizedBranches && !authorizedBranches.includes(query.branch_id)) throw notFound();
  const output = await withRequestOrganization(organizationId, async (tx) => {
    if (query.branch_id && !await tx.branch.findFirst({ where: { id: query.branch_id, organization_id: organizationId }, select: { id: true } })) throw notFound();
    const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
    if (!book) throw notFound('accounting.book_not_activated');
    const branchIds = query.branch_id ? [query.branch_id] : authorizedBranches;
    const report = await financialStatement(tx, { organizationId, bookId: book.id, kind: query.kind, from: query.from,
      through: query.through, branchIds, language: req.language?.startsWith('ar') ? 'ar' : 'en', format: query.format });
    if (query.format === 'csv') {
      await recordWithin(tx, { organization_id: organizationId, user_id: actorId, action: 'export', entity_type: 'accounting_report', entity_id: book.id,
        description: `export ${query.kind}`, changes: { from: { before: null, after: query.from ?? null }, through: { before: null, after: query.through }, branch_id: { before: null, after: query.branch_id ?? null } } });
    }
    return report;
  });
  if (query.format === 'csv' && 'csv' in output && output.csv) return fileResponse(res, { stream: Readable.from(output.csv), size: output.csv.length,
    mimeType: 'text/csv; charset=utf-8', fileName: `accounting-${query.kind}-${query.through}.csv` });
  return successResponse(res, output);
}
