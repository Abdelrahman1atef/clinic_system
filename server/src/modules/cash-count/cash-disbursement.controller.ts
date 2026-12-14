import type { Request, Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { badRequest, forbidden } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { allowedBranchIds } from '../branch/branch.service';
import { createdResponse, successResponse } from '../../utils/response';
import { prepareCashDisbursement, approveCashDisbursement, listCashDisbursements } from './cash-disbursement.service';
import { prepareDisbursementBody } from './cash-disbursement.validator';

const rejectSupport = (req: Request) => { if ((req as AuthRequest).supportSession) throw forbidden(); };

export async function prepare(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const result = await withRequestOrganization(organizationId, (tx) => prepareCashDisbursement(tx, {
    organizationId, actorId, branchIds: allowedBranchIds(), idempotencyKey, body: prepareDisbursementBody(req),
  }));
  return createdResponse(res, result, 'messages.cash_disbursement_prepared');
}

export async function approve(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const result = await withRequestOrganization(organizationId, (tx) => approveCashDisbursement(tx, {
    organizationId, actorId, branchIds: allowedBranchIds(), id: req.params.id as string,
  }));
  return successResponse(res, result, 'messages.cash_disbursement_approved');
}

export async function list(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const items = await withRequestOrganization(organizationId, (tx) => listCashDisbursements(tx, {
    organizationId, branchIds: allowedBranchIds(),
  }));
  return successResponse(res, { items });
}
