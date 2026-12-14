import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { badRequest, forbidden } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { successResponse } from '../../utils/response';
import { allowedBranchIds } from '../branch/branch.service';
import { approveCostAllocation, listCostAllocations, prepareCostAllocation } from './cost-allocations.service';
import { costAllocationBody, costAllocationId } from './cost-allocations.validator';

const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };
export async function getCostAllocations(req: AuthRequest, res: Response) {
  rejectSupport(req); const { organization_id: organizationId } = currentUser(req);
  const rows = await withRequestOrganization(organizationId, (tx) => listCostAllocations(tx, { organizationId, branchIds: allowedBranchIds() }));
  return successResponse(res, { items: rows });
}
export async function postCostAllocation(req: AuthRequest, res: Response) {
  rejectSupport(req); const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim(); if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const row = await withRequestOrganization(organizationId, (tx) => prepareCostAllocation(tx, { organizationId, actorId, branchIds: allowedBranchIds(),
    idempotencyKey, body: costAllocationBody(req) }));
  return successResponse(res, row);
}
export async function approveCostAllocationRequest(req: AuthRequest, res: Response) {
  rejectSupport(req); const { id: actorId, organization_id: organizationId } = currentUser(req);
  const row = await withRequestOrganization(organizationId, (tx) => approveCostAllocation(tx, { organizationId, actorId, branchIds: allowedBranchIds(), id: costAllocationId(req) }));
  return successResponse(res, row);
}
