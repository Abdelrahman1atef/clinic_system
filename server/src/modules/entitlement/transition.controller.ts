import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { badRequest, forbidden } from '../../shared/errors';
import { withRequestOrganization } from '../../config/db';
import { successResponse } from '../../utils/response';
import { accessRevision, applySwitch, previewSwitch } from './transition.service';
import { applyTransitionBody, previewQuery } from './transition.validator';
import { bust } from './entitlement.service';
import type { AccessState } from './transition';

/** A support session may read, but a licence switch changes what the clinic can do and is the owner's own act. */
const rejectSupport = (req: AuthRequest) => {
  if (req.supportSession) throw forbidden();
};

/** The revision the caller has to send back with its switch. */
export async function getAccessRevision(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const revision = await withRequestOrganization(organizationId, (tx) => accessRevision(tx, organizationId));
  return successResponse(res, { revision });
}

/** What a switch would do, without doing it. A read: it takes no lock and writes nothing. */
export async function getTransitionPreview(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const { to, approvedBy } = previewQuery(req);
  const preview = await withRequestOrganization(organizationId, (tx) =>
    previewSwitch(tx, { organizationId, actorId, to: to as AccessState, approvedBy })
  );
  return successResponse(res, preview);
}

/** Apply one direction, or refuse it and say which checks refused. */
export async function postTransition(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const body = applyTransitionBody(req);
  const result = await withRequestOrganization(organizationId, (tx) =>
    applySwitch(tx, {
      organizationId,
      actorId,
      to: body.to,
      expectedRevision: body.expectedRevision,
      idempotencyKey,
      approvedBy: body.approvedBy,
      reason: body.reason,
    })
  );
  // The resolver caches the organisation's entitlements for a minute; a switch that just landed must be visible on the next request, not after the TTL.
  await bust(organizationId);
  return successResponse(res, result);
}
