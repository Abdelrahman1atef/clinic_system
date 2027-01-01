import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import * as authService from './auth.service';
import { successResponse, errorResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { readCookie, setSessionCookie, clearSessionCookie, cookieLifetimeOf, SESSION_COOKIE_NAME } from '../../shared/cookies';
import { isAppError } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import { isHandoff } from './auth.handoff';
import { capabilities, env, type DeploymentCapabilities, type DeploymentProfile } from '../../config/env';
import { googleSignInSettings } from './google/google-signin.config';
import { recoveryCodeFile, resetWithRecoveryCode } from '../../recovery/http';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const sessionContext = (req: Request) => ({ user_agent: userAgent(req) });

/** 034 (§6 rule 27): the browser origin of the request (Origin, else the Referer's origin) — hand-over and `wrong_host`. */
export const requestOrigin = (req: Request): string | null => {
  const origin = req.get('origin');
  if (origin && origin !== 'null') return origin;
  try {
    return new URL(req.get('referer') ?? '').origin;
  } catch {
    return null;
  }
};

const requestMeta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** The response body never carries the refresh token (026 R1) — only the controller sees it, to set the cookie. */
const stripRefreshToken = <T extends { refreshToken?: string }>(session: T) => {
  const { refreshToken: _omitted, ...body } = session;
  return body;
};

/**
 * The refresh cookie lives exactly as long as the session it belongs to: the sign-in answer carries what the session has left
 * of its absolute lifetime, and the cookie is set to that instead of the constant. A rotation twenty days into a thirty-day
 * session therefore leaves a cookie that dies in ten days, not one that claims another thirty.
 */
const setSession = (res: Response, session: { refreshToken: string; refresh_expires_in?: number }) =>
  setSessionCookie(res, session.refreshToken, { maxAgeSeconds: cookieLifetimeOf(session) });

export const login = async (req: Request, res: Response) => {
  const { identifier, email, password, remember_me } = req.body as { identifier?: string; email?: string; password: string; remember_me?: boolean };
  // 064: the sign-in name (or, for a client that still sends one, the address).
  const who = String(identifier ?? email ?? '');
  // *Keep me signed in* picks the session's limits (12 h idle / 30 days against 1 h / 12 h). It is a preference and nothing
  // more: the second factor, when the account has one, is asked for exactly as it is when the box is unticked.
  const result = await authService.loginUser(who, password, { ...sessionContext(req), ip_address: clientIp(req), origin: requestOrigin(req), remembered: remember_me === true });
  // 028: a correct password may only earn a second step — no session and no cookie until it is taken.
  if (authService.isChallenge(result)) return successResponse(res, result, 'messages.factor_required');
  // 034: on another clinic's address — no session here, the user is handed over to their own.
  if (isHandoff(result)) return successResponse(res, result, 'messages.handoff_required');
  // 035 (§6 rule 29): several clinics and none to open by itself — the person chooses (no session, no cookie yet).
  if (authService.isChoice(result)) return successResponse(res, result, 'messages.choose_clinic');
  // Owner 2026-10-24 (§6 rule 34): a first-time password — the person chooses their own before any session (no cookie).
  if (authService.isPasswordChange(result)) return successResponse(res, result, 'messages.password_change_required');
  setSession(res, result);
  return successResponse(res, stripRefreshToken(result), 'messages.login_success');
};

/** The end of a sign-in step that may also answer a challenge or a hand-over (035: choose, switch). */
const sendSignIn = (res: Response, result: Awaited<ReturnType<typeof authService.chooseMembership>>) => {
  if (authService.isChallenge(result)) return successResponse(res, result, 'messages.factor_required');
  if (isHandoff(result)) return successResponse(res, result, 'messages.handoff_required');
  setSession(res, result);
  return successResponse(res, stripRefreshToken(result), 'messages.login_success');
};

/** `POST /auth/choose` (035, §6 rule 29): the chooser's token and the chosen membership. */
export const choose = async (req: Request, res: Response) => {
  const { token, user_id } = req.body as { token: string; user_id: string };
  const result = await authService.chooseMembership(token, user_id, { ...sessionContext(req), ip_address: clientIp(req), origin: requestOrigin(req) }, requestMeta(req));
  return sendSignIn(res, result);
};

/** `GET /auth/memberships` (035, §6 rule 30): the person's clinics for *Switch clinic*. */
export const memberships = async (req: Request, res: Response) => successResponse(res, await authService.membershipsFor(currentUser(req)));

/** `POST /auth/switch` (035, §6 rule 30): another membership of the same person; this browser's session ends. */
export const switchClinic = async (req: Request, res: Response) => {
  const result = await authService.switchMembership(
    currentUser(req),
    String(req.body.user_id),
    readCookie(req, SESSION_COOKIE_NAME),
    { ...sessionContext(req), ip_address: clientIp(req), origin: requestOrigin(req) },
    requestMeta(req)
  );
  // The old session is gone either way; a challenge or a hand-over leaves no cookie on this address.
  if (authService.isChallenge(result) || isHandoff(result)) clearSessionCookie(res);
  return sendSignIn(res, result);
};

/** `POST /auth/factor/verify`: the second step with a code or a recovery code — the session opens here. */
export const verifyFactor = async (req: Request, res: Response) => {
  const { challenge_token, code, recovery_code } = req.body as { challenge_token: string; code?: string; recovery_code?: string };
  const session = await authService.verifyFactor(challenge_token, { code, recovery_code }, { ...sessionContext(req), ip_address: clientIp(req), origin: requestOrigin(req) }, requestMeta(req));
  if (isHandoff(session)) return successResponse(res, session, 'messages.handoff_required');
  setSession(res, session);
  return successResponse(res, stripRefreshToken(session), 'messages.login_success');
};

/** `POST /auth/handoff/peek` (todo-later 652): who the hand-over code signs in here, without spending it. */
export const peekHandoff = async (req: Request, res: Response) => successResponse(res, await authService.describeHandoff(String(req.body.code), requestOrigin(req)));

/** `POST /auth/handoff/redeem` (034, §6 rule 27): the hand-over code opens the session on this address. */
export const redeemHandoff = async (req: Request, res: Response) => {
  const session = await authService.redeemHandoff(String(req.body.code), { ...sessionContext(req), ip_address: clientIp(req), origin: requestOrigin(req) }, requestMeta(req));
  setSession(res, session);
  return successResponse(res, stripRefreshToken(session), 'messages.login_success');
};

export const refresh = async (req: Request, res: Response) => {
  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  if (!cookieToken) return errorResponse(res, 401, 'errors.invalid_refresh_token');
  try {
    const { session, rotated } = await authService.refreshSession(cookieToken, { ...sessionContext(req), origin: requestOrigin(req) });
    if (rotated) setSession(res, session);
    return successResponse(res, stripRefreshToken(session), 'messages.token_refreshed');
  } catch (err) {
    if (isAppError(err) && (err.messageKey === 'errors.invalid_refresh_token' || err.messageKey === 'errors.session_reused' || err.messageKey === 'errors.wrong_host')) {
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
  const revoked = await authService.logout(cookieToken, all === true || all === 'true', requestOrigin(req));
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
/**
 * 079 (#358): what the sign-in screen needs to know about this installation before anyone has signed in - whether it has a
 * trial and a self-service sign-up, or is one clinic's own machine.
 *
 * It is a public answer on purpose: the screen that offers *start a free trial* is shown before a session exists. It says
 * nothing about a clinic, only about the installation the person is already talking to, and it is derived from
 * `capabilitiesOf` so the screen and the routes cannot disagree about what this installation is.
 */
export const installationFacts = (
  profile: DeploymentProfile,
  caps: Pick<DeploymentCapabilities, 'trial' | 'publicSite' | 'googleSignIn'>,
  googleClientConfigured: boolean = googleSignInSettings !== null,
): { profile: DeploymentProfile; trial: boolean; signup: boolean; google_sign_in: boolean } => ({
  profile,
  trial: caps.trial,
  signup: caps.publicSite,
  /**
   * #754: the sign-in screen offers *Continue with Google* only where this is true - the profile has the capability **and** a client
   * is configured. The capability is checked here rather than at the call site, so a local installation cannot be told it has Google
   * even if someone sets the client's three values on it: its routes refuse Google, and a button that leads to a refusal is worse
   * than no button.
   */
  google_sign_in: caps.googleSignIn && googleClientConfigured,
});

export const installation = async (_req: Request, res: Response) =>
  successResponse(res, {
    ...installationFacts(env.DEPLOYMENT_PROFILE, capabilities),
    /**
     * 079 (#531): on a clinic's own machine the sign-in screen's *forgot password* asks for the recovery code, and it has to say where that code is.
     * The path is the server's to state, not the screen's to guess: the installer, the reset tool and this answer name one file, and an installation
     * whose data folder moved (`RECOVERY_CODE_FILE`) says so here rather than showing a path that does not exist.
     */
    ...(env.DEPLOYMENT_PROFILE === 'local' ? { recovery_code_file: recoveryCodeFile() } : {}),
  });

export const tenantStatus = async (req: Request, res: Response) => successResponse(res, await authService.tenantStatusFor(currentUser(req), (req as Request & { language?: string }).language?.toLowerCase().startsWith('ar') ? 'ar' : 'en'));

export const forgotPassword = async (req: Request, res: Response) => {
  const t = (req as Request & { t: Translate }).t;
  await authService.forgotPassword(String(req.body.email), t);
  return successResponse(res, null, 'messages.forgot_password_sent');
};

/**
 * 079 (#531): the offline reset on a clinic's own machine - the recovery code instead of the e-mailed link. Public by nature: the person using it cannot
 * sign in, which is why they are on this screen. The route is refused on the hosted profile (`recovery/http.ts`), where the e-mail flow stays as it is.
 */
export const recoveryReset = async (req: Request, res: Response) => {
  const { code, newPassword } = req.body as { code: string; newPassword: string };
  const result = await resetWithRecoveryCode({ code, password: newPassword });
  return successResponse(res, result, 'messages.recovery_password_reset');
};

export const resetPassword = async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as { token: string; newPassword: string };
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await authService.resetPassword(token, newPassword, sessionContext(req), meta);
  if (result && authService.isChallenge(result)) return successResponse(res, result, 'messages.password_reset_success');
  if (result) setSession(res, result);
  return successResponse(res, result ? stripRefreshToken(result) : null, 'messages.password_reset_success');
};

/** FR-005a (selfAudited — auth.service records the audit entry). */
export const changePassword = async (req: Request, res: Response) => {
  const { current_password, new_password } = req.body as { current_password: string; new_password: string };
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await authService.changePassword(currentUser(req), current_password, new_password, sessionContext(req), meta);
  setSession(res, result);
  return successResponse(res, stripRefreshToken(result), 'messages.password_changed');
};
