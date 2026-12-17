import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { errorResponse } from '../utils/response';
import { loadOrganizationContext, setContextActor, setContextBranchAccess, setContextSupportSession } from '../shared/request-context';
import { hasIdle, revokedBefore, touchIdle } from '../modules/auth/auth.repository';
import { CLINIC_AUDIENCE, CLINIC_ISSUER } from '../modules/auth/auth.constants';
import { tenantRefusal } from './tenant-status.middleware';
import { supportRefusal } from './support-session.middleware';
import * as supportSessionService from '../modules/support-session/support-session.service';
import { resolveBranchAccess } from '../modules/branch/branch.service';
import { epochRefuses, readState, recoveryRefusal } from '../shared/installation-state/installation-state.repository';

export interface AuthUser {
  id: string;
  email: string;
  branch_id: string;
  organization_id: string;
  /** Role slugs at sign-in time (spec §6). Informational: grants are resolved per request by `requirePermission`. */
  roles: string[];
  /** 026 (R6): millisecond-precision issue time — compared against `auth:revoked-before:<user>` for immediate revocation. */
  iat_ms?: number;
  /** 028 (P47): a support token's session id, the operator behind it and whether it is read-only. */
  sid?: string;
  imp?: string;
  ro?: boolean;
  /** SEC-05: the clinic session's id - every real request counts as activity on its idle marker. */
  ses?: string;
}

/** 028: the live support session a request runs in (set by `authenticate` for a support token). */
export interface SupportSessionContext {
  id: string;
  mode: 'read_only' | 'full';
  adminId: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
  supportSession?: SupportSessionContext;
}

/**
 * Requires a valid `Authorization: Bearer <jwt>` header. Every failure
 * (missing, wrong scheme, malformed, bad signature, expired) answers with the
 * 401 envelope so callers cannot distinguish cases (FR-008). 026 (R6, FR-005): a token issued before the user's
 * sessions were revoked (deactivation, password change/reset, delete) is refused with 401 `errors.session_revoked`;
 * Redis being unreachable fails the route closed with 503 (sessions already require Redis — 005).
 */
/** 047: the `X-Branch-Id` header must look like a branch id; anything else is ignored (the default branch is used). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return errorResponse(res, 401, 'errors.unauthorized');
  }

  const token = header.slice('Bearer '.length).trim();
  let user: AuthUser;
  try {
    // C2-13: a clinic token names its audience and issuer (a token minted without them, or for another realm, is refused).
    user = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], audience: CLINIC_AUDIENCE, issuer: CLINIC_ISSUER }) as AuthUser;
  } catch {
    return errorResponse(res, 401, 'errors.unauthorized');
  }
  // 027: a platform token never opens a clinic route, even if the two secrets were ever configured alike.
  if ((user as AuthUser & { aud?: unknown }).aud === 'platform') return errorResponse(res, 401, 'errors.unauthorized');

  try {
    // 028 (P48): a support token has no user session of its own to revoke - its session row is the authority (checked below).
    const revokedAt = user.sid ? null : await revokedBefore(user.id);
    if (revokedAt !== null && (user.iat_ms === undefined || user.iat_ms < revokedAt)) {
      return errorResponse(res, 401, 'errors.session_revoked');
    }
    // T039-01 (§19.5 steps 9 and 11): the installation's own watermark and its recovery state, read once per request from a 30-second
    // cache. A token minted before a restore is refused - a session from the old host cannot follow the data onto the new one - and a
    // recovered installation refuses writes until it is activated (recovery.middleware.ts holds the decision and the reasoning).
    const installation = await readState();
    if (epochRefuses(user.iat_ms, installation.session_epoch)) {
      return errorResponse(res, 401, 'errors.session_revoked');
    }
    const recovery = recoveryRefusal(installation, req.method);
    if (recovery !== null) {
      return errorResponse(res, recovery.status, recovery.message, {
        code: 'recovery_mode',
        armed_at: installation.armed_at?.toISOString() ?? null,
        reason: installation.reason ?? null,
      });
    }
    // SEC-05 (finish plan D1): a session idle for more than an hour is over. Only a request made within a minute of the person's own
    // input (`X-User-Active: 1`) keeps it alive - the app's polls, bell and retries carry no such header, so a tab left open on
    // the Today board still goes idle. A refresh is no activity either.
    if (user.ses) {
      const alive = req.headers['x-user-active'] === '1' ? await touchIdle(user.ses) : await hasIdle(user.ses);
      if (!alive) return errorResponse(res, 401, 'errors.session_idle', { code: 'session_idle' });
    }
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }

  req.user = user;
  setContextActor(user.organization_id, user.id);
  // 045 (MVP v1.43 §12 rule 36): the clinic currency's digits, for every money amount this request writes or answers.
  try {
    await loadOrganizationContext();
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }

  // 047 (MVP v1.45 §6 rule 35): the member's branches, read now, and the active one (the header's switcher, else the default).
  try {
    const header = req.headers['x-branch-id'];
    const requested = typeof header === 'string' && UUID_PATTERN.test(header) ? header : undefined;
    const access = await resolveBranchAccess(user, requested);
    req.user = { ...user, branch_id: access.active };
    setContextBranchAccess(access);
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }

  // 028 (P48): a support token is only as good as its session row - active, unexpired, operator and target still active.
  if (user.sid) {
    try {
      const live = await supportSessionService.check(user.sid, { id: user.id, organization_id: user.organization_id, imp: user.imp });
      req.supportSession = { id: live.id, mode: live.mode, adminId: live.admin_id };
      setContextSupportSession();
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401) return errorResponse(res, 401, 'errors.support_session_ended', { code: 'support_session_ended' });
      return errorResponse(res, 503, 'errors.service_unavailable');
    }
  }

  // 027 (MVP v1.22 §25 P11): the organisation's lifecycle status, checked on every authenticated clinic request.
  try {
    const refusal = await tenantRefusal(req, user);
    if (refusal) return errorResponse(res, refusal.status, refusal.key, { code: refusal.code });
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }

  // 028 (P49): what a support session may not do, whatever the acted-as user's grants.
  if (req.supportSession) {
    const denied = supportRefusal(req, req.supportSession.mode === 'read_only');
    if (denied) return errorResponse(res, denied.status, denied.key, { code: denied.key.replace('errors.', '') });
  }
  return next();
};

/** Narrow helper for controllers: the authenticated user (routes always run `authenticate` first). */
export const currentUser = (req: Request): AuthUser => {
  const user = (req as AuthRequest).user;
  if (!user) {
    // Defensive: should be unreachable behind `authenticate`.
    throw Object.assign(new Error('errors.unauthorized'), { status: 401 });
  }
  return user;
};
