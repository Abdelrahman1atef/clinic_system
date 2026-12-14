import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { allowedBranchIds } from '../branch/branch.service';
import { withRequestOrganization } from '../../config/db';
import { badRequest, forbidden } from '../../shared/errors';
import { successResponse } from '../../utils/response';
import { approveManualEntry, listManualEntries, prepareManualEntry, prepareProcessorFee } from './manual-entries.service';
import { manualEntryBody, manualEntryId, processorFeeBody } from './manual-entries.validator';

const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };
export async function getManualEntries(req: AuthRequest, res: Response) {
  rejectSupport(req); const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listManualEntries(tx, { organizationId, branchIds: allowedBranchIds() })) });
}
export async function postManualEntry(req: AuthRequest, res: Response) {
  rejectSupport(req); const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim(); if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const result = await withRequestOrganization(organizationId, (tx) => prepareManualEntry(tx, { organizationId, actorId,
    branchIds: allowedBranchIds(), idempotencyKey, body: manualEntryBody(req) }));
  return successResponse(res, result);
}
export async function postProcessorFee(req: AuthRequest, res: Response) {
  rejectSupport(req); const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim(); if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const result = await withRequestOrganization(organizationId, (tx) => prepareProcessorFee(tx, { organizationId, actorId,
    branchIds: allowedBranchIds(), idempotencyKey, body: processorFeeBody(req) }));
  return successResponse(res, result);
}
export async function approveManualEntryRequest(req: AuthRequest, res: Response) {
  rejectSupport(req); const { id: actorId, organization_id: organizationId } = currentUser(req);
  const result = await withRequestOrganization(organizationId, (tx) => approveManualEntry(tx, { organizationId, actorId,
    branchIds: allowedBranchIds(), entryId: manualEntryId(req) }));
  return successResponse(res, result);
}
