import type { Request, Response } from 'express';
import * as service from './support-session.service';
import { successResponse, createdResponse, noContentResponse, errorResponse } from '../../utils/response';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { clientIp, userAgent } from '../../shared/request-meta';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';

const meta = (req: Request): service.Meta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });
const actorOf = (req: Request): service.Actor => {
  const admin = currentAdmin(req);
  return { id: admin.id, role: admin.role, name: admin.name };
};

/** `GET /platform/support-sessions`. */
export const list = async (req: Request, res: Response) =>
  successResponse(
    res,
    await service.list({
      organization_id: req.query.organization as string | undefined,
      status: req.query.status as never,
      platform_admin_id: req.query.admin as string | undefined,
    })
  );

/** `POST /platform/tenants/:id/support-sessions`. The audit entry says `request` when an Owner must still approve. */
export const start = async (req: Request, res: Response) => {
  const organizationId = req.params.id as string;
  const body = req.body as service.StartInput;
  const { session, event } = await service.start(actorOf(req), organizationId, { ...body, reason: String(body.reason).trim(), ticket_reference: String(body.ticket_reference).trim() }, meta(req));
  setAuditContext(res, { organization_id: organizationId, target_id: session.id, target_type: 'support_session', action: `support_session.${event === 'requested' ? 'request' : 'start'}`, reason: session.reason });
  return createdResponse(res, session, `messages.support_session_${event}`);
};

/** `POST /platform/support-sessions/:id/open`: `{ url }` for the operator's own active session. */
export const open = async (req: Request, res: Response) => {
  const { row, url } = await service.open(actorOf(req), req.params.id as string);
  setAuditContext(res, { organization_id: row.organization_id, target_id: row.id });
  return successResponse(res, { url });
};

/** `POST /platform/support-sessions/:id/end`. */
export const end = async (req: Request, res: Response) => {
  const session = await service.end(req.params.id as string, { kind: 'operator', actor: actorOf(req) }, meta(req));
  setAuditContext(res, { organization_id: session.organization.id, target_id: session.id });
  return successResponse(res, session, 'messages.support_session_ended');
};

/** `POST /auth/support-session` (public by nature: the one-time code is the credential; no cookie, no refresh token). */
export const exchange = async (req: Request, res: Response) =>
  successResponse(res, await service.exchange(String(req.body.code), { user_agent: userAgent(req), ip_address: clientIp(req) }));

/** `POST /auth/support-session/end`: the support token ends its own session. */
export const endOwn = async (req: Request, res: Response) => {
  const supportSession = (req as AuthRequest).supportSession;
  void currentUser(req);
  // C2-12: an ordinary token has no support session to end - 403, never a database error.
  if (!supportSession) return errorResponse(res, 403, 'errors.support_session_required');
  await service.endOwn(supportSession.id, meta(req));
  return noContentResponse(res);
};
