import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { allowedBranchIds } from '../branch/branch.service';
import { withRequestOrganization } from '../../config/db';
import { forbidden, badRequest } from '../../shared/errors';
import { successResponse } from '../../utils/response';
import { createContractSchedule, createFixedAsset, disposeFixedAsset, listCostSchedules } from './schedules.service';
import { assetDisposalBody, contractScheduleBody, fixedAssetBody } from './schedules.validator';

const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };

export async function listAccountingCostSchedules(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => listCostSchedules(tx, {
    organizationId, branchIds: allowedBranchIds(),
  })));
}

export async function postAccountingContractSchedule(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const result = await withRequestOrganization(organizationId, (tx) => createContractSchedule(tx, {
    organizationId, actorId, branchIds: allowedBranchIds(), idempotencyKey, body: contractScheduleBody(req),
  }));
  return successResponse(res, result);
}

export async function postAccountingFixedAsset(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const result = await withRequestOrganization(organizationId, (tx) => createFixedAsset(tx, {
    organizationId, actorId, branchIds: allowedBranchIds(), idempotencyKey, body: fixedAssetBody(req),
  }));
  return successResponse(res, result);
}

export async function disposeAccountingFixedAsset(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const assetId = Array.isArray(req.params.assetId) ? req.params.assetId[0] : req.params.assetId;
  const result = await withRequestOrganization(organizationId, (tx) => disposeFixedAsset(tx, {
    organizationId, actorId, branchIds: allowedBranchIds(), assetId, idempotencyKey, body: assetDisposalBody(req),
  }));
  return successResponse(res, result);
}
