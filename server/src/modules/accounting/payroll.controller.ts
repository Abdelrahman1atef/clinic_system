import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { allowedBranchIds } from '../branch/branch.service';
import { withRequestOrganization } from '../../config/db';
import { forbidden } from '../../shared/errors';
import { successResponse } from '../../utils/response';
import { createCompensationVersion, importPayroll, listPayroll, previewPayrollImport } from './payroll.service';
import { compensationBody, payrollImportBody } from './payroll.validator';

const allowed = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };
export async function getPayroll(req: AuthRequest, res: Response) {
  allowed(req); const { organization_id } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organization_id, (tx) => listPayroll(tx, organization_id, allowedBranchIds())));
}
export async function putCompensation(req: AuthRequest, res: Response) {
  allowed(req); const { id: actorId, organization_id } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organization_id, (tx) => createCompensationVersion(tx, { organizationId: organization_id, actorId, body: compensationBody(req) })));
}
export async function postPayrollImport(req: AuthRequest, res: Response) {
  allowed(req); const { id: actorId, organization_id } = currentUser(req);
  const batchKey = req.get('Idempotency-Key')!.trim();
  const branchIds = allowedBranchIds();
  const body = payrollImportBody(req);
  if (branchIds && body.rows.some((row) => !branchIds.includes(row.branch_id))) throw forbidden();
  const result = await withRequestOrganization(organization_id, (tx) => importPayroll(tx, { organizationId: organization_id, actorId,
    batchKey, periodStart: body.period_start, rows: body.rows }));
  return successResponse(res, result);
}
export async function previewPayroll(req: AuthRequest, res: Response) {
  allowed(req); const { organization_id } = currentUser(req);
  const branchIds = allowedBranchIds(); const body = payrollImportBody(req);
  if (branchIds && body.rows.some((row) => !branchIds.includes(row.branch_id))) throw forbidden();
  const result = await withRequestOrganization(organization_id, (tx) => previewPayrollImport(tx, { organizationId: organization_id,
    periodStart: body.period_start, rows: body.rows }));
  return successResponse(res, result);
}
