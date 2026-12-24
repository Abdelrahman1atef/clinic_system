import type { Request, Response } from 'express';
import * as service from './platform-auth.service';
import * as passkey from './platform-auth.passkey';
import { successResponse, createdResponse, errorResponse, noContentResponse } from '../../utils/response';
import { clientIp, userAgent } from '../../shared/request-meta';
import { PLATFORM_COOKIE, clearSessionCookie, readCookie, setSessionCookie } from '../../shared/cookies';
import { isAppError } from '../../shared/errors';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import { REFRESH_TOKEN_TTL_SECONDS } from './platform-auth.constants';
import { setAuditContext } from '../platform-audit/platform-audit.service';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const translator = (req: Request): Translate => (req as Request & { t: Translate }).t;
const context = (req: Request): service.PlatformContext => ({ user_agent: userAgent(req), ip_address: clientIp(req) });

const cookieTarget = { ...PLATFORM_COOKIE, maxAgeSeconds: REFRESH_TOKEN_TTL_SECONDS };

/** The response body never carries the refresh token — only the controller sees it, to set the cookie. */
const withoutRefreshToken = <T extends { refreshToken?: string }>(session: T) => {
  const { refreshToken: _omitted, ...body } = session;
  return body;
};

/** Names the administrator of a sign-in step in the audit entry (the request carries no platform token yet). */
const auditAdmin = (res: Response, admin: { id: string; role: Parameters<typeof setAuditContext>[1]['role'] }) =>
  setAuditContext(res, { platform_admin_id: admin.id, role: admin.role, target_id: admin.id });

export const login = async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };
  // The attempted e-mail is recorded (an unknown one has no administrator to name); never the password.
  setAuditContext(res, { changes: { email: String(email).trim().toLowerCase().slice(0, 255) } });
  const result = await service.login(email, password, context(req));
  // #694: with no second step the password sign-in answers with the session itself - the same body and the same cookie the second step used to
  // produce - so a console that reverses the decision gets the challenge branch back unchanged.
  if ('refreshToken' in result) {
    auditAdmin(res, result.admin);
    setSessionCookie(res, result.refreshToken, cookieTarget);
    return successResponse(res, withoutRefreshToken(result), 'messages.login_success');
  }
  return successResponse(res, result, 'messages.platform_challenge');
};

export const factorSetup = async (req: Request, res: Response) =>
  successResponse(res, await service.startFactorSetup(String(req.body.challenge_token)));

export const factorConfirm = async (req: Request, res: Response) => {
  const { challenge_token, code } = req.body as { challenge_token: string; code: string };
  const session = await service.confirmFactor(challenge_token, code, context(req), translator(req));
  auditAdmin(res, session.admin);
  setSessionCookie(res, session.refreshToken, cookieTarget);
  return successResponse(res, withoutRefreshToken(session), 'messages.login_success');
};

export const factorVerify = async (req: Request, res: Response) => {
  const { challenge_token, code, recovery_code } = req.body as { challenge_token: string; code?: string; recovery_code?: string };
  const session = await service.verifyFactor(challenge_token, { code, recovery_code }, context(req), translator(req));
  auditAdmin(res, session.admin);
  setAuditContext(res, { changes: { method: recovery_code ? 'recovery_code' : 'code' } });
  setSessionCookie(res, session.refreshToken, cookieTarget);
  return successResponse(res, withoutRefreshToken(session), 'messages.login_success');
};

export const refresh = async (req: Request, res: Response) => {
  const token = readCookie(req, PLATFORM_COOKIE.name);
  if (!token) return errorResponse(res, 401, 'errors.invalid_refresh_token');
  try {
    const session = await service.refresh(token, context(req));
    setSessionCookie(res, session.refreshToken, cookieTarget);
    return successResponse(res, withoutRefreshToken(session), 'messages.token_refreshed');
  } catch (err) {
    if (isAppError(err) && (err.messageKey === 'errors.invalid_refresh_token' || err.messageKey === 'errors.platform_session_idle')) {
      clearSessionCookie(res, PLATFORM_COOKIE);
    }
    throw err;
  }
};

export const logout = async (req: Request, res: Response) => {
  await service.logout(readCookie(req, PLATFORM_COOKIE.name));
  clearSessionCookie(res, PLATFORM_COOKIE);
  return successResponse(res, null, 'messages.logout_success');
};

export const stepUp = async (req: Request, res: Response) => {
  const admin = currentAdmin(req);
  // #694: the credential is the password, re-entered. The code field comes back with the flag.
  return successResponse(res, await service.stepUp(admin.id, admin.sid, { code: req.body?.code, password: req.body?.password }));
};

export const me = async (req: Request, res: Response) => successResponse(res, await service.me(currentAdmin(req).id));

/** 030: PUT /auth/me/theme — the signed-in administrator's own row only. */
export const setTheme = async (req: Request, res: Response) => successResponse(res, await service.setTheme(currentAdmin(req).id, req.body.theme));

export const changePassword = async (req: Request, res: Response) => {
  const admin = currentAdmin(req);
  const { current_password, new_password } = req.body as { current_password: string; new_password: string };
  await service.changePassword(admin.id, admin.sid, current_password, new_password, translator(req));
  return successResponse(res, null, 'messages.password_changed');
};

export const recoveryCodes = async (req: Request, res: Response) =>
  successResponse(res, await service.regenerateRecoveryCodes(currentAdmin(req).id, translator(req)));

export const acceptInvite = async (req: Request, res: Response) => {
  const { token, password } = req.body as { token: string; password: string };
  const result = await service.acceptInvite(token, password, context(req));
  if ('refreshToken' in result) {
    auditAdmin(res, result.admin);
    setSessionCookie(res, result.refreshToken, cookieTarget);
    return successResponse(res, withoutRefreshToken(result), 'messages.login_success');
  }
  return successResponse(res, result, 'messages.platform_challenge');
};

// ---- 028 US10: passkeys --------------------------------------------------------------------------------------------------

export const passkeys = async (req: Request, res: Response) => successResponse(res, await passkey.list(currentAdmin(req).id));

export const passkeyRegistrationOptions = async (req: Request, res: Response) => successResponse(res, await passkey.registrationOptions(currentAdmin(req).id));

export const passkeyRegister = async (req: Request, res: Response) => {
  const created = await passkey.register(currentAdmin(req).id, String(req.body.name), req.body.response, translator(req));
  setAuditContext(res, { target_id: created.id, changes: { name: created.name } });
  return createdResponse(res, created, 'messages.passkey_added');
};

export const passkeyRemove = async (req: Request, res: Response) => {
  const removed = await passkey.remove(currentAdmin(req).id, String(req.params.id), translator(req));
  setAuditContext(res, { target_id: String(req.params.id), changes: { name: removed.name } });
  return noContentResponse(res);
};

/** One route pair serves the sign-in second step (a challenge token in the body) and step-up (the signed-in session). */
export const passkeyOptions = async (req: Request, res: Response) => {
  // `req.body` is undefined when the request carries no body at all, and this route's validator only checks the token
  // when one is sent (`validatePasskeyOptions`), so a bodyless POST reaches here (#60).
  const token = req.body?.challenge_token as string | undefined;
  if (token) return successResponse(res, await passkey.signInOptions(token));
  const admin = currentAdmin(req);
  return successResponse(res, await passkey.stepUpOptions(admin.id, admin.sid));
};

export const passkeyVerify = async (req: Request, res: Response) => {
  const token = req.body.challenge_token as string | undefined;
  if (!token) {
    const admin = currentAdmin(req);
    setAuditContext(res, { changes: { method: 'passkey', purpose: 'step_up' } });
    return successResponse(res, await passkey.stepUpVerify(admin.id, admin.sid, req.body.response));
  }
  const session = await passkey.signInVerify(token, req.body.response, context(req));
  auditAdmin(res, session.admin);
  setAuditContext(res, { changes: { method: 'passkey', purpose: 'sign_in' } });
  setSessionCookie(res, session.refreshToken, cookieTarget);
  return successResponse(res, withoutRefreshToken(session), 'messages.login_success');
};
