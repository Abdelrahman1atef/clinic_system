import type { Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { forbidden } from '../../shared/errors';
import { minorDigits } from '../../shared/currency-units';
import { allowedBranchIds } from '../branch/branch.service';
import { withRequestOrganization } from '../../config/db';
import { createdResponse, successResponse } from '../../utils/response';
import { matchBankStatementLine, importBankStatement, listBankMatchCandidates, listBankStatementLines, listBankStatements } from './bank-reconciliation.service';

type ImportBody = { account_id: string; statement_ref: string; csv: string };
type MatchBody = { allocations: Array<{ journal_line_id: string; amount_minor: string }> };

export async function importStatement(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const actor = currentUser(req);
  const input = matchedData<ImportBody>(req, { locations: ['body'] });
  const result = await withRequestOrganization(actor.organization_id, async (tx) => {
    const organization = await tx.organization.findFirst({ where: { id: actor.organization_id }, select: { currency: true } });
    return importBankStatement(tx, { organizationId: actor.organization_id, actorId: actor.id, branchIds: allowedBranchIds(),
      accountId: input.account_id, statementRef: input.statement_ref, csv: input.csv, minorDigits: minorDigits(organization?.currency) });
  });
  return createdResponse(res, result, 'accounting.bank_statement_imported');
}

export async function getStatements(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const actor = currentUser(req);
  return successResponse(res, await withRequestOrganization(actor.organization_id, (tx) => listBankStatements(tx, actor.organization_id)));
}

export async function getStatementLines(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const actor = currentUser(req);
  const id = req.params.id as string;
  return successResponse(res, await withRequestOrganization(actor.organization_id, (tx) => listBankStatementLines(tx,
    { organizationId: actor.organization_id, statementId: id })));
}

export async function getMatchCandidates(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const actor = currentUser(req);
  return successResponse(res, await withRequestOrganization(actor.organization_id, (tx) => listBankMatchCandidates(tx, {
    organizationId: actor.organization_id, lineId: req.params.id as string, branchIds: allowedBranchIds(),
  })));
}

export async function matchStatementLine(req: AuthRequest, res: Response) {
  if (req.supportSession) throw forbidden();
  const actor = currentUser(req);
  const input = matchedData<MatchBody>(req, { locations: ['body'] });
  const result = await withRequestOrganization(actor.organization_id, (tx) => matchBankStatementLine(tx, {
    organizationId: actor.organization_id, actorId: actor.id, branchIds: allowedBranchIds(), lineId: req.params.id as string,
    allocations: input.allocations,
  }));
  return successResponse(res, result, 'accounting.bank_line_matched');
}
