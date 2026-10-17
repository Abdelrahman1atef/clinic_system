import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as authService from './auth.service';
import { successResponse, errorResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { readCookie, setSessionCookie, clearSessionCookie, SESSION_COOKIE_NAME } from '../../shared/cookies';
import { isAppError } from '../../shared/errors';
import * as auditService from '../audit/audit.service';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const sessionContext = (req: Request) => ({ user_agent: userAgent(req) });

const requestMeta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** The response body never carries the refresh token (026 R1) — only the controller sees it, to set the cookie. */
const stripRefreshToken = <T extends { refreshToken?: string }>(session: T) => {
  const { refreshToken: _omitted, ...body } = session;
  return body;
};

export const login = async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };
  const result = await authService.loginUser(email, password, { ...sessionContext(req), ip_address: clientIp(req) });
  // 028: a correct password may only earn a second step — no session and no cookie until it is taken.
  if (authService.isChallenge(result)) return successResponse(res, result, 'messages.factor_required');
  setSessionCookie(res, result.refreshToken);
  return successResponse(res, stripRefreshToken(result), 'messages.login_success');
};

/** `POST /auth/factor/verify`: the second step with a code or a recovery code — the session opens here. */
export const verifyFactor = async (req: Request, res: Response) => {
  const { challenge_token, code, recovery_code } = req.body as { challenge_token: string; code?: string; recovery_code?: string };
  const session = await authService.verifyFactor(challenge_token, { code, recovery_code }, { ...sessionContext(req), ip_address: clientIp(req) }, requestMeta(req));
  setSessionCookie(res, session.refreshToken);
  return successResponse(res, stripRefreshToken(session), 'messages.login_success');
};

export const refresh = async (req: Request, res: Response) => {
  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  if (!cookieToken) return errorResponse(res, 401, 'errors.invalid_refresh_token');
  try {
    const { session, rotated } = await authService.refreshSession(cookieToken, sessionContext(req));
    if (rotated) setSessionCookie(res, session.refreshToken);
    return successResponse(res, stripRefreshToken(session), 'messages.token_refreshed');
  } catch (err) {
    if (isAppError(err) && (err.messageKey === 'errors.invalid_refresh_token' || err.messageKey === 'errors.session_reused')) {
      clearSessionCookie(res);
    }
    throw err;
  }
};

/** 026 (R2): no JWT on this route — the audit entry's actor comes from the cookie's own session, recorded here
 * (the generic audit middleware has no `req.user` to attribute it to). Nothing to audit when the cookie is
 * missing or unknown (idempotent: nothing happened). */
export const logout = async (req: Request, res: Response) => {
  const { all } = req.body as { all?: boolean | string };
  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  const revoked = await authService.logout(cookieToken, all === true || all === 'true');
  clearSessionCookie(res);
  if (revoked) {
    await auditService.record({
      organization_id: revoked.organizationId,
      branch_id: revoked.branchId,
      user_id: revoked.userId,
      action: 'logout',
      entity_type: 'user',
      entity_id: revoked.userId,
      description: auditService.describe('logout', 'user', revoked.userId),
      changes: null,
      ip_address: clientIp(req),
      user_agent: userAgent(req),
    });
  }
  return successResponse(res, null, 'messages.logout_success');
};

/** 027: the clinic app polls this while a banner shows, and after a refused change. */
export const tenantStatus = async (req: Request, res: Response) => successResponse(res, await authService.tenantStatusFor(currentUser(req), (req as Request & { language?: string }).language?.toLowerCase().startsWith('ar') ? 'ar' : 'en'));

export const forgotPassword = async (req: Request, res: Response) => {
  const t = (req as Request & { t: Translate }).t;
  await authService.forgotPassword(String(req.body.email), t);
  return successResponse(res, null, 'messages.forgot_password_sent');
};

export const resetPassword = async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as { token: string; newPassword: string };
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await authService.resetPassword(token, newPassword, sessionContext(req), meta);
  if (result && authService.isChallenge(result)) return successResponse(res, result, 'messages.password_reset_success');
  if (result) setSessionCookie(res, result.refreshToken);
  return successResponse(res, result ? stripRefreshToken(result) : null, 'messages.password_reset_success');
};

/** FR-005a (selfAudited — auth.service records the audit entry). */
export const changePassword = async (req: Request, res: Response) => {
  const { current_password, new_password } = req.body as { current_password: string; new_password: string };
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await authService.changePassword(currentUser(req), current_password, new_password, sessionContext(req), meta);
  setSessionCookie(res, result.refreshToken);
  return successResponse(res, stripRefreshToken(result), 'messages.password_changed');
};
