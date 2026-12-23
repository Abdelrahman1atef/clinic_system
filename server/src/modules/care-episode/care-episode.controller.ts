import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { successResponse } from '../../utils/response';
import * as service from './care-episode.service';
import * as assignment from './care-episode.assignment';

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const policyStatus = async (_req: Request, res: Response) =>
  successResponse(res, service.policyStatus());

export const discoverTakeovers = async (req: Request, res: Response) =>
  successResponse(res, await service.discoverTakeovers(actorOf(req)));

export const takeoverContext = async (req: Request, res: Response) =>
  successResponse(res, await service.takeoverContext(req.params.encounterId as string, actorOf(req)));

export const takeover = async (req: Request, res: Response) => {
  const result = await service.emergencyTakeover(
    req.params.encounterId as string,
    actorOf(req),
    Number(req.body.expected_revision),
    req.body.reason as string,
    req.body.confirm === true,
    req.body.idempotency_key as string,
  );
  return successResponse(res, result, 'messages.care_episode_taken_over');
};

const assignmentActor = (req: Request): assignment.AssignmentActor => {
  const { id, organization_id } = currentUser(req);
  return { id, organization_id };
};

const offer = (kind: assignment.TransferKind, resolveMissing = false) => async (req: Request, res: Response) =>
  successResponse(res, await assignment.createTransferOffer({
    ...(req.params.encounterId ? { encounterId: req.params.encounterId as string } : { appointmentId: req.params.appointmentId as string }),
    actor: assignmentActor(req),
    kind,
    targetId: req.body.target_user_id as string,
    expectedRevision: Number(req.body.expected_revision),
    idempotencyKey: req.body.idempotency_key as string,
    reason: req.body.reason as string,
    reasonCategory: req.body.reason_category as string,
    evidenceReference: req.body.evidence_reference as string | undefined,
    resolveMissing,
  }));

export const providerTransferOffer = offer('provider');

/** The manager path: an immediate move, so it takes no target acceptance and returns the new responsibility revision. */
export const providerReassignment = async (req: Request, res: Response) =>
  successResponse(res, await assignment.reassignProvider({
    ...(req.params.encounterId ? { encounterId: req.params.encounterId as string } : { appointmentId: req.params.appointmentId as string }),
    actor: assignmentActor(req),
    targetId: req.body.target_user_id as string,
    expectedRevision: Number(req.body.expected_revision),
    idempotencyKey: req.body.idempotency_key as string,
    reason: req.body.reason as string,
    reasonCategory: req.body.reason_category as string,
  }), 'messages.care_episode_provider_reassigned');
export const deskHandoverOffer = offer('receptionist');
export const resolveMissingAssignment = offer('receptionist', true);

export const acceptTransfer = async (req: Request, res: Response) =>
  successResponse(res, await assignment.respondToTransferOffer(req.params.offerId as string, assignmentActor(req), 'accept'));
export const rejectTransfer = async (req: Request, res: Response) =>
  successResponse(res, await assignment.respondToTransferOffer(req.params.offerId as string, assignmentActor(req), 'reject'));
export const withdrawTransfer = async (req: Request, res: Response) =>
  successResponse(res, await assignment.respondToTransferOffer(req.params.offerId as string, assignmentActor(req), 'withdraw'));

const assignmentContext = (type: 'appointment' | 'encounter') => async (req: Request, res: Response) =>
  successResponse(res, await assignment.getAssignmentContext({ type, id: req.params.parentId as string }, assignmentActor(req)));
export const encounterAssignmentContext = assignmentContext('encounter');
export const appointmentAssignmentContext = assignmentContext('appointment');

export const assignmentTargets = async (req: Request, res: Response) =>
  successResponse(res, await assignment.listAssignmentTargets({ type: req.query.parent_type as 'appointment' | 'encounter', id: req.query.parent_id as string }, req.query.kind as assignment.TransferKind, assignmentActor(req)));

export const myTransferOffers = async (req: Request, res: Response) =>
  successResponse(res, await assignment.listMyTransferOffers(assignmentActor(req)));
