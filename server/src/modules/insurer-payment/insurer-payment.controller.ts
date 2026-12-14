import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as insurerService from './insurer-payment.service';
import * as insurerApproval from './insurer-payment.approval';
import * as adjudicationApproval from './insurer-payment.adjudication-approval';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';

const actorOf = (req: Request): insurerService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/**
 * 050 (MVP v1.48 §20 note, FR-004): Income Read mapped explicitly — only `all` reads every insurer's money; a doctor's (a), or any
 * other narrower scope, reads their own. Before 050 every scope but `summary` read as everyone's.
 */
const scopeOf = (req: Request): insurerService.Scope => (resolvedPermission(req)?.scope === 'all' ? 'all' : 'self');

export const getReceivables = async (req: Request, res: Response) => successResponse(res, await insurerService.receivables(req.params.id as string, actorOf(req), scopeOf(req)));

export const createInsurerPayment = async (req: Request, res: Response) =>
  createdResponse(res, await insurerService.createInsurerPayment(req.body, actorOf(req)), 'messages.insurer_payment_recorded');

export const reverseInsurerPayment = async (req: Request, res: Response) =>
  successResponse(
    res,
    await insurerService.reverseInsurerPayment(req.params.id as string, req.body.reason as string, actorOf(req), { ip_address: clientIp(req), user_agent: userAgent(req) }),
    'messages.insurer_payment_reversed'
  );

export const adjudicateInsurerDenial = async (req: Request, res: Response) =>
  createdResponse(res, await insurerService.adjudicateInsurerDenial(
    req.params.invoiceId as string, req.body, actorOf(req), req.header('Idempotency-Key')!,
  ), 'messages.insurer_denial_recorded');

export const listInsurerAdjudications = async (req: Request, res: Response) =>
  successResponse(res, await insurerService.listAdjudications(actorOf(req)));

export const submitAllocationRequest = async (req: Request, res: Response) =>
  createdResponse(res, await insurerApproval.submitAllocationRequest(req.params.id as string, req.body, actorOf(req)), 'messages.insurer_allocation_request_submitted');

export const submitReversalRequest = async (req: Request, res: Response) =>
  createdResponse(res, await insurerApproval.submitReversalRequest(req.params.id as string, req.body, actorOf(req)), 'messages.insurer_reversal_request_submitted');

export const listAllocationRequests = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.listAllocationRequests(actorOf(req), req.path.endsWith('/mine')));

export const decideAllocationRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideAllocationRequest(req.params.requestId as string, actorOf(req), req.params.action as 'approve' | 'reject' | 'withdraw', req.body.reason));

export const approveAllocationRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideAllocationRequest(req.params.requestId as string, actorOf(req), 'approve', req.body.reason));

export const rejectAllocationRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideAllocationRequest(req.params.requestId as string, actorOf(req), 'reject', req.body.reason));

export const withdrawAllocationRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideAllocationRequest(req.params.requestId as string, actorOf(req), 'withdraw', req.body.reason));

export const listReversalRequests = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.listReversalRequests(actorOf(req), req.path.endsWith('/mine')));

export const submitAdjudicationRequest = async (req: Request, res: Response) => {
  const { reason, ...adjudication } = req.body;
  return createdResponse(res, await adjudicationApproval.submit(req.params.invoiceId as string, {
    adjudication, reason, idempotency_key: req.header('Idempotency-Key')!,
  }, actorOf(req)), 'messages.insurer_denial_recorded');
};

export const listAdjudicationRequests = async (req: Request, res: Response) =>
  successResponse(res, await adjudicationApproval.list(actorOf(req), req.path.endsWith('/mine')));

export const approveAdjudicationRequest = async (req: Request, res: Response) =>
  successResponse(res, await adjudicationApproval.decide(req.params.requestId as string, actorOf(req), 'approve', req.body.reason));

export const rejectAdjudicationRequest = async (req: Request, res: Response) =>
  successResponse(res, await adjudicationApproval.decide(req.params.requestId as string, actorOf(req), 'reject', req.body.reason));

export const withdrawAdjudicationRequest = async (req: Request, res: Response) =>
  successResponse(res, await adjudicationApproval.decide(req.params.requestId as string, actorOf(req), 'withdraw', req.body.reason));

export const approveReversalRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideReversalRequest(req.params.requestId as string, actorOf(req), 'approve', req.body.reason));

export const rejectReversalRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideReversalRequest(req.params.requestId as string, actorOf(req), 'reject', req.body.reason));

export const withdrawReversalRequest = async (req: Request, res: Response) =>
  successResponse(res, await insurerApproval.decideReversalRequest(req.params.requestId as string, actorOf(req), 'withdraw', req.body.reason));

export const listInsurerPayments = async (req: Request, res: Response) =>
  successResponse(res, await insurerService.listInsurerPayments(matchedData(req, { locations: ['query'] }) as insurerService.ListQuery, actorOf(req), scopeOf(req)));
