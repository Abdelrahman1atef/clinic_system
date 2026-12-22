import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as paymentService from './payment.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import * as refundApproval from './payment.refund-approval';
import * as permissionService from '../permission/permission.service';

const actorOf = (req: Request): paymentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** 039: the admission a payment may cause is audited with the request's address. */
const requestMeta = (req: Request): paymentService.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

export const createPayment = async (req: Request, res: Response) =>
  createdResponse(
    res,
    // Audit FIN-13 (D6): the `Idempotency-Key` header (validated, optional) makes a re-submitted request replay the first payment.
    await paymentService.createPayment(req.params.id as string, req.body, actorOf(req), requestMeta(req), (req.get('Idempotency-Key') ?? '').trim() || undefined, resolvedPermission(req)?.scope === 'all'),
    'messages.payment_recorded'
  );

export const createPatientAdvance = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.createPatientAdvance(
    req.params.patientId as string, req.body, actorOf(req), (req.get('Idempotency-Key') ?? '').trim() || undefined,
  ), 'messages.payment_recorded');

export const applyPatientAdvance = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.applyPatientAdvance(
    req.params.id as string, req.body, actorOf(req), (req.get('Idempotency-Key') ?? '').trim(),
  ), 'messages.payment_recorded');

export const refundPatientAdvance = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.refundPatientAdvance(
    req.params.id as string, req.body, actorOf(req), (req.get('Idempotency-Key') ?? '').trim(),
  ), 'messages.refund_recorded');

export const reversePatientAdvance = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.reversePatientAdvance(
    req.params.id as string, req.body, actorOf(req), (req.get('Idempotency-Key') ?? '').trim(),
  ), 'messages.refund_recorded');

/** 050 (MVP v1.48 §20 note, FR-004): only a full Payments Read lists everyone's payments — a narrower grant lists the reader's own. */
const scopeOf = (req: Request): paymentService.ListScope => (resolvedPermission(req)?.scope === 'all' ? 'all' : 'self');

export const listPayments = async (req: Request, res: Response) =>
  successResponse(res, await paymentService.listPayments(matchedData(req, { locations: ['query'] }) as paymentService.ListQuery, actorOf(req), scopeOf(req)));

export const listPatientAdvances = async (req: Request, res: Response) =>
  successResponse(res, await paymentService.listPatientAdvances(matchedData(req, { locations: ['query'] }) as paymentService.ListQuery, actorOf(req), scopeOf(req)));

export const refundPayment = async (req: Request, res: Response) => {
  if (CARE_EPISODE_POLICY_MODE === 'strict') {
    const pending = await refundApproval.submitEpisodeRefund(
      req.params.id as string, req.body, actorOf(req), requestMeta(req),
    );
    if (pending) return createdResponse(res, pending, 'messages.financial_request_submitted');
  }
  return createdResponse(res, await paymentService.refundPayment(req.params.id as string, req.body, actorOf(req)), 'messages.refund_recorded');
};

export const listRefundRequests = async (req: Request, res: Response) =>
  successResponse(res, await refundApproval.listRefundRequests(actorOf(req)));

export const listMyRefundRequests = async (req: Request, res: Response) =>
  successResponse(res, await refundApproval.listRefundRequests(actorOf(req), true));

export const approveRefundRequest = async (req: Request, res: Response) =>
  createdResponse(res, await refundApproval.approveRefundRequest(req.params.id as string, actorOf(req), req.body.reason as string | undefined), 'messages.refund_recorded');

export const declineRefundRequest = async (req: Request, res: Response) =>
  successResponse(res, await refundApproval.closeRefundRequest(req.params.id as string, actorOf(req), 'rejected', req.body.reason as string | undefined));

export const withdrawRefundRequest = async (req: Request, res: Response) =>
  successResponse(res, await refundApproval.closeRefundRequest(req.params.id as string, actorOf(req), 'withdrawn', req.body.reason as string | undefined));

/**
 * #446 (Owner's decision, 2026-12-22): the ticket is judged by the invoice read, not by the payments work list - a reader who
 * may read every invoice reprints the slip of a payment a colleague took. Anything narrower is refused (`paymentTicket`).
 */
const readsEveryInvoice = async (req: Request): Promise<boolean> => {
  const granted = await permissionService.effectivePermissions(currentUser(req).id);
  const read = granted?.find((p) => p.resource === 'invoices' && p.action === 'read');
  return read?.scope === 'all';
};

/** `GET /payments/:id/ticket` - v1.63.12, MVP §12 rule 46 (Payments Read, and a full invoice read). */
export const getTicket = async (req: Request, res: Response) =>
  successResponse(res, await paymentService.paymentTicket(req.params.id as string, actorOf(req), await readsEveryInvoice(req)));
