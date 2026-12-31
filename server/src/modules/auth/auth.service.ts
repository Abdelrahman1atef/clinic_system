import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env, isTest, capabilitiesOf, type DeploymentCapabilities } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import * as authRepository from './auth.repository';
import * as permissionService from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import * as announcementService from '../announcement/announcement.service';
import { AuthUser } from '../../middleware/auth.middleware';
import { releaseSlot, takeSlot } from '../../middleware/rate-limit.middleware';
import { ACCESS_TOKEN_TTL_SECONDS, CLINIC_AUDIENCE, CLINIC_ISSUER, hashToken, OPAQUE_TOKEN_BYTES, remainingAbsoluteSeconds, sessionLimits, type RefreshSession } from './auth.constants';
import * as auditService from '../audit/audit.service';
import { cleanPreferences } from '../user/user.constants';
import { imageUrl } from '../../shared/images';
import { bannerOf, canSignIn, statusOf, trialDaysLeft } from '../../shared/tenant-status';
import { runAsOrganization } from '../../shared/request-context';
import { appUrlFor } from '../../shared/app-url';
import { CHALLENGE_TTL_SECONDS, deleteChallenge, findChallenge, issueChallenge, type ChallengePurpose } from '../../shared/challenge';
import * as mfaService from '../mfa/mfa.service';
import { logEvent } from '../../shared/log/events';
import { consumeHandoff, handoffFor, isForeignHost, isHandoff, peekHandoff, type Handoff } from './auth.handoff';
import { CHOICE_TTL_SECONDS, consumeChoice, issueChoice } from './auth.choose';
import * as identityService from '../identity/identity.service';
import { resolveHost } from '../../shared/tenant-hosts';
import { memberBranchList } from '../branch/branch.service';

const HASH_ROUNDS = 10;
/**
 * Audit 2026-10-19 (AUD-05; 2026-10 review F3): an unknown e-mail costs the same bcrypt round as a wrong password, so
 * the time of a refusal does not tell whether the account exists (the platform sign-in does the same).
 */
const DUMMY_HASH = bcrypt.hashSync('not-a-real-clinic-password', HASH_ROUNDS);

/** 028 (research R5): the clinic sign-in's challenge namespace in `shared/challenge.ts`. */
const CHALLENGE_NAMESPACE = 'clinic';

interface ClinicChallenge {
  user_id: string;
  organization_id: string;
  purpose: ChallengePurpose;
  /** The box was ticked at the password step; the second step must not lose it. */
  remembered?: boolean;
}

/** The answer to a correct password when a second step is needed — no session, no cookie (MVP v1.23 §6 rule 22). */
export interface FactorChallenge {
  challenge: 'code' | 'factor_setup';
  challenge_token: string;
  expires_in: number;
}

export const isChallenge = (result: unknown): result is FactorChallenge => typeof result === 'object' && result !== null && 'challenge' in result;

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface SessionContext {
  user_agent: string | null;
  /** 026 (R8): the client address — only the sign-in path uses it, to count a failed attempt against it. */
  ip_address?: string | null;
  /** 034 (§6 rule 27): the browser origin of a sign-in or refresh — another clinic's address gets a hand-over or `wrong_host`. */
  origin?: string | null;
  /** 035 (§6 rule 30): the person's second factor was proven in this sign-in (kept on the refresh session). */
  factor?: boolean;
  /** SEC-05: set by a refresh - the rotated session keeps its id and its first sign-in time (idle and absolute limits). */
  sid?: string;
  started_ms?: number;
  /** The person ticked *keep me signed in* on this device: the long limits, and the flag is carried by every rotation. */
  remembered?: boolean;
}

/** 035 (§6 rule 29): the answer to a proven password when the person must choose a clinic — no session, no cookie. */
export interface ClinicChoice {
  choose: { token: string; expires_in: number; memberships: identityService.MembershipChoice[] };
}

export const isChoice = (result: unknown): result is ClinicChoice => typeof result === 'object' && result !== null && 'choose' in result;

/**
 * Owner 2026-10-24 (MVP v1.39 §6 rule 34): the answer to a right first-time password — no session, only a single-use token for
 * the set-password step (`POST /auth/reset-password`, the screen of the e-mailed link), which then signs the person in.
 */
export interface PasswordChange {
  password_change: { token: string; expires_in: number };
}

export const isPasswordChange = (result: unknown): result is PasswordChange => typeof result === 'object' && result !== null && 'password_change' in result;

export interface SupportContact {
  phone?: string;
  whatsapp?: string;
  email?: string;
}

/** 026 (D19, FR-056): the configured support contact, or `null` when nothing is configured. */
export const supportContact = (): SupportContact | null => {
  const contact: SupportContact = {};
  if (env.SUPPORT_PHONE) contact.phone = env.SUPPORT_PHONE;
  if (env.SUPPORT_WHATSAPP) contact.whatsapp = env.SUPPORT_WHATSAPP;
  if (env.SUPPORT_EMAIL) contact.email = env.SUPPORT_EMAIL;
  return Object.keys(contact).length ? contact : null;
};

const opaqueToken = () => crypto.randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');

/** 026 (R6): `iat_ms` is a custom millisecond-precision claim — the built-in `iat` is seconds, too coarse for
 * `authenticate` to compare reliably against `auth:revoked-before:<user>` right after a revoking write. */
const signAccessToken = (payload: AuthUser, issuedAtMs: number, sid: string) =>
  jwt.sign({ ...payload, iat_ms: issuedAtMs, ses: sid }, env.JWT_SECRET, {
    algorithm: 'HS256',
    audience: CLINIC_AUDIENCE,
    issuer: CLINIC_ISSUER,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });

/** Issues the §6 pair: 15-minute JWT + 7-day opaque refresh token persisted (hashed) in Redis. */
const issuePair = async (user: { id: string; email: string | null; branch_id: string; organization_id: string }, roles: string[], ctx: SessionContext) => {
  const payload: AuthUser = { id: user.id, email: user.email, branch_id: user.branch_id, organization_id: user.organization_id, roles };
  // SEC-05: a sign-in starts a session (id + start time); a refresh carries both over.
  const sid = ctx.sid ?? crypto.randomUUID();
  const token = signAccessToken(payload, Date.now(), sid);
  const refreshToken = opaqueToken();
  const session: RefreshSession = {
    user_id: user.id,
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_agent: ctx.user_agent,
    issued_at: new Date().toISOString(),
    ...(ctx.factor ? { factor: true } : {}),
    sid,
    started_ms: ctx.started_ms ?? Date.now(),
    ...(ctx.remembered ? { remembered: true } : {}),
  };
  try {
    await authRepository.saveRefreshToken(refreshToken, session, !ctx.sid);
  } catch (err) {
    // Never hand out a session we cannot revoke (spec edge case "Redis unavailable").
    logger.error('Cannot persist refresh token', { error: (err as Error).message });
    throw new AppError(503, 'errors.service_unavailable');
  }
  /**
   * The refresh cookie lives exactly as long as the session has left, never a fresh window: the remaining absolute lifetime,
   * recomputed on every rotation from the first sign-in. The access token's own TTL is unchanged.
   */
  return {
    token,
    refreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_expires_in: remainingAbsoluteSeconds(session.started_ms, session.remembered),
  };
};

type SessionUser = NonNullable<Awaited<ReturnType<typeof authRepository.findUserById>>>;

/**
 * The login payload for an authenticated user: roles, effective permissions, scopes, a fresh token pair and the
 * support contact (D19). `refreshToken` is for the *controller* to set as the session cookie (026 R1) — it is
 * never part of the object a caller sends to the client.
 */
export const openSession = (user: SessionUser, ctx: SessionContext) =>
  // 028: everything the payload reads (roles, grants, organisation, room) is the user's own organisation's.
  runAsOrganization(user.organization_id, () => buildSession(user, ctx));

/** How a session's tokens are issued: the ordinary pair (cookie + access token), or a support session's single token (028). */
type IssueTokens = (user: SessionUser, roles: string[], ctx: SessionContext) => Promise<{ token: string; refreshToken: string; expires_in: number; refresh_expires_in?: number }>;

const buildSession = async (user: SessionUser, ctx: SessionContext, issue: IssueTokens = issuePair) => {
  // Spec §6: role slugs travel in the token; the effective permissions let the client shape its UI
  // without a second request (the API re-resolves grants on every call — 003 research R1).
  const roles = await permissionService.rolesOfUser(user.id);
  const { effective, withheld } = await permissionService.effectiveAndWithheld(user.id);
  const permissions = permissionService.permissionKeys(effective);
  const scopes = permissionService.permissionScopes(effective);
  const [pair, organizationBrief, default_room, tenantStatus, entitlements] = await Promise.all([
    issue(user, roles, ctx),
    authRepository.findOrganizationBrief(user.organization_id),
    user.default_room_id ? authRepository.findRoomBrief(user.default_room_id) : Promise.resolve(null),
    statusOf(user.organization_id),
    entitlementService.resolve(user.organization_id),
  ]);
  // 027 (MVP v1.22 §25 P11): the clinic's lifecycle status and the banner this user should see (null = none).
  const organization = organizationBrief
    ? {
        ...organizationBrief,
        status: tenantStatus,
        banner: bannerOf(tenantStatus, roles.includes('owner'), { cause: organizationBrief.status_cause, endsAt: organizationBrief.trial_ends_at }),
        trial_days_left: tenantStatus === 'trialing' ? trialDaysLeft(organizationBrief.trial_ends_at) : null,
      }
    : organizationBrief;

  // The password hash, the sealed authenticator secret, the replay marker and the hashed recovery codes never leave the server.
  // 035: those columns on the membership are no longer read — the person's factor decides `mfa.enrolled`.
  const { password_hash: _omitted, totp_secret: _secret, totp_last_step: _step, recovery_codes: _codes, mfa_enrolled_at: _enrolled, ...safeUser } = user;
  const identity = await identityService.findById(user.identity_id);
  const mfa = {
    enrolled: identity ? mfaService.isEnrolled(identity) : false,
    required: await mfaService.isRequired({ id: user.id, organization: { mfa_required_for_all: organizationBrief?.mfa_required_for_all ?? false } }),
  };
  // MVP v1.6 §6 rule 9: the user's own interface preferences travel with the session (known keys only).
  // 021 US17: the organisation's name for the top bar (shown while there is no logo).
  // 021 US18: where the user menu reads the user's photo (null without one).
  // 021 US16 (FR-104): the default room by name, for the dashboard's *My card*.
  const avatar_url = imageUrl(`/users/${user.id}/avatar`, user.avatar);
  return {
    token: pair.token,
    expires_in: pair.expires_in,
    // What the refresh cookie may live for: the session's remaining absolute lifetime, computed by `issuePair`. It has to
    // travel with the payload, because the controller sets the cookie's Max-Age from it and nothing else carries it.
    refresh_expires_in: pair.refresh_expires_in,
    refreshToken: pair.refreshToken,
    user: {
      ...safeUser, avatar_url, default_room, organization, preferences: cleanPreferences(user.preferences), roles, permissions, scopes, mfa,
      // 079: what this installation's profile can do, so a screen does not offer a control that does nothing. It travels **inside `user`**, which is the
      // object the client reads and the one every sign-in path already carries - a sibling of `user` was dropped by `SessionPayload` on login, refresh,
      // change-password, handoff and quick-login, and the card went on offering a factor that would never be asked for.
      capabilities: { mfa: capabilitiesOf(env).mfa },
      ...entitlementPayload(entitlements),
      // #47: pairs the roles grant that the plan removes - the client shows the control disabled with its reason, not missing.
      withheld_permissions: permissionService.permissionKeys(withheld),
      // 047 (MVP v1.45 §6 rule 35): the branches the header's switcher offers (every active one with `branches:access_all`).
      branches: await memberBranchList(user),
    },
    support: supportContact(),
  };
};

/** What a support token carries beyond the ordinary claims (MVP v1.23 section 25 P47). */
export interface SupportTokenClaims {
  sid: string;
  imp: string;
  ro: boolean;
  expires_at: Date;
}

/**
 * 028 (P47): the acted-as user's login payload for a support session. The token is signed with `JWT_SECRET`, audience
 * `clinic`, claims `sid` / `imp` / `ro`, and expires when the session does; there is no refresh token and no cookie (the
 * caller sends none), and nothing here counts as the user's own sign-in.
 */
export const openSupportSession = async (userId: string, claims: SupportTokenClaims, ctx: SessionContext) => {
  const user = await authRepository.findUserById(userId);
  if (!user) throw new AppError(401, 'errors.support_session_ended');
  const issue: IssueTokens = async (u, roles) => {
    const payload = { id: u.id, email: u.email, branch_id: u.branch_id, organization_id: u.organization_id, roles, iat_ms: Date.now(), sid: claims.sid, imp: claims.imp, ro: claims.ro, aud: CLINIC_AUDIENCE, iss: CLINIC_ISSUER, exp: Math.floor(claims.expires_at.getTime() / 1000) };
    return { token: jwt.sign(payload, env.JWT_SECRET, { algorithm: 'HS256' }), refreshToken: '', expires_in: Math.max(1, Math.floor((claims.expires_at.getTime() - Date.now()) / 1000)) };
  };
  const { refreshToken: _none, ...session } = await runAsOrganization(user.organization_id, () => buildSession(user, ctx, issue));
  return session;
};

/**
 * 028: what the client needs to hide tools and lock record modules (the permissions are already narrowed).
 *
 * 079 WP-24 T140-01: `withheld_modules` says why each read-only module is read-only, for the ones a purchase would not fix - the specialty, an override, a
 * switch. The refusal a clinic meets on the dental chart has to say which of those it is; without the reason it can only say "not in your plan", which
 * points a clinic that could never buy the module at a plan that would not grant it.
 */
const entitlementPayload = (e: entitlementService.Entitlements) => {
  // The shape the client reads, not a bare reason: a reason alone cannot say whether a switch is off for ever or merely not in force, and a prerequisite
  // refusal names the module it waits on. Both are on `sources[key]` already, so they travel with the reason rather than being fetched a second time.
  const withheld: Record<string, { reason: entitlementService.WithheldReason; flag_state: entitlementService.FlagState | null; prerequisite: string | null }> = {};
  for (const key of e.readOnlyModules) {
    const reason = entitlementService.purchaseWithheldBy(e, key);
    if (!reason) continue;
    withheld[key] = { reason, flag_state: e.sources[key]?.flag_state ?? null, prerequisite: e.sources[key]?.prerequisite ?? null };
  }
  return {
    modules: e.modules,
    read_only_modules: e.readOnlyModules,
    features: e.features,
    withheld_modules: withheld,
  };
};

/**
 * D5/R8: a sign-in guess counts against its address (successful sign-ins never count). Audit 2026-10-19 (AUD-22): the
 * slot is taken *before* the guess is checked and given back when it was right or never checked — a parallel burst past
 * the limit is refused unchecked (429).
 */
const takeAddressSlot = async (ctx: SessionContext) => {
  if (ctx.ip_address) await takeSlot('signin', ctx.ip_address, 15 * 60, env.RATE_LIMIT_SIGNIN);
};
const releaseAddressSlot = async (ctx: SessionContext) => {
  if (ctx.ip_address) await releaseSlot('signin', ctx.ip_address);
};

const accountLocked = (seconds: number) => new AppError(423, 'errors.account_locked', undefined, { minutes: Math.max(1, Math.ceil(seconds / 60)) });

/**
 * 035 (§6 rules 28, 31): checks a person's password with the lock-out on the person (identity id) — shared by the sign-in
 * and the acceptance of an invitation by someone who already has an account (rule 32). `null` identity = unknown e-mail.
 */
export const provePassword = async (identity: identityService.IdentityRecord | null, password: string, ctx: SessionContext, email?: string): Promise<identityService.IdentityRecord> => {
  await takeAddressSlot(ctx);
  if (!identity || !identity.password_hash || identity.status !== 'active') {
    // D13 (audit C2-07): an unknown e-mail locks exactly like a known one - its guesses are counted under the e-mail's hash, so the
    // answer (423 after the same number of tries) tells nobody whether the account exists. The per-address bucket counts too.
    const key = email ? `unknown:${hashToken(email.trim().toLowerCase())}` : null;
    if (key) {
      const lockedFor = await authRepository.lockRemainingSeconds(key);
      if (lockedFor > 0) {
        await releaseAddressSlot(ctx);
        logEvent('auth.login.failed', { realm: 'clinic', reason: 'locked', ip: ctx.ip_address ?? null });
        throw accountLocked(lockedFor);
      }
      const failures = await authRepository.recordLoginFailure(key);
      if (failures > env.LOGIN_MAX_FAILURES) {
        await authRepository.lockAccount(key);
        await releaseAddressSlot(ctx);
        logEvent('auth.login.failed', { realm: 'clinic', reason: 'locked', ip: ctx.ip_address ?? null });
        throw accountLocked(env.LOGIN_LOCK_MINUTES * 60);
      }
      if (failures >= env.LOGIN_MAX_FAILURES) await authRepository.lockAccount(key);
    }
    await bcrypt.compare(password, DUMMY_HASH);
    logEvent('auth.login.failed', { realm: 'clinic', reason: 'unknown_account', ip: ctx.ip_address ?? null });
    throw new AppError(401, 'errors.invalid_credentials');
  }

  // Spec §6 rule 8: a locked account refuses even the right password.
  const lockedFor = await authRepository.lockRemainingSeconds(identity.id);
  if (lockedFor > 0) {
    await releaseAddressSlot(ctx);
    logEvent('auth.login.failed', { realm: 'clinic', reason: 'locked', ip: ctx.ip_address ?? null });
    throw accountLocked(lockedFor);
  }

  // Audit 2026-10-19 (AUD-22): the attempt is counted before the password is checked, so parallel guesses past the limit
  // are refused unchecked; a right password gives its slot back (the counter keeps counting failures only).
  const failures = await authRepository.recordLoginFailure(identity.id);
  if (failures > env.LOGIN_MAX_FAILURES) {
    await authRepository.lockAccount(identity.id);
    await releaseAddressSlot(ctx);
    logEvent('auth.login.failed', { realm: 'clinic', reason: 'locked', ip: ctx.ip_address ?? null });
    throw accountLocked(env.LOGIN_LOCK_MINUTES * 60);
  }

  const matches = await bcrypt.compare(password, identity.password_hash);
  if (!matches) {
    if (failures >= env.LOGIN_MAX_FAILURES) {
      await authRepository.lockAccount(identity.id);
      logEvent('auth.account.locked', { realm: 'clinic', seconds: env.LOGIN_LOCK_MINUTES * 60 });
    }
    logEvent('auth.login.failed', { realm: 'clinic', reason: 'wrong_password', ip: ctx.ip_address ?? null });
    throw new AppError(401, 'errors.invalid_credentials');
  }

  await Promise.all([authRepository.releaseLoginAttempt(identity.id), releaseAddressSlot(ctx)]);
  return identity;
};

/**
 * 064 (owner 2026-12-30): the identifier is the person's sign-in name, or their e-mail — `findByIdentifier` accepts both,
 * so every person who signed in with an address before names existed still signs in exactly as they did.
 */
export const loginUser = async (identifier: string, password: string, ctx: SessionContext) => {
  const identity = await provePassword(await identityService.findByIdentifier(identifier), password, ctx, identifier);
  if (identity.must_change_password) return passwordChangeFor(identity, ctx);
  return openForIdentity(identity, ctx);
};

/**
 * §6 rule 34 (v1.39): a first-time password only buys the set-password step — a single-use token (the reset token, its TTL) for the
 * membership this sign-in would open, never a session; choosing the new password ends the first-time one and signs the person in.
 */
const passwordChangeFor = async (identity: identityService.IdentityRecord, ctx: SessionContext): Promise<PasswordChange> => {
  const memberships = await identityService.membershipsOf(identity.id);
  if (memberships.length === 0) throw new AppError(401, 'errors.invalid_credentials');
  const host = await resolveHost(ctx.origin);
  const pick = identityService.pickMembership(identity, memberships, host?.organization_id ?? null);
  const userId = pick.kind === 'choose' ? pick.options[0].user_id : pick.userId;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, userId);
  logEvent('auth.login.succeeded', { realm: 'clinic', method: 'first_password' });
  return { password_change: { token, expires_in: env.PASSWORD_RESET_TTL_MINUTES * 60 } };
};

/**
 * 035 (§6 rule 29, research R5): after the password, the membership that opens — the only one, the clinic of the address
 * in use, the only openable one, the last used — or the chooser.
 */
const openForIdentity = async (identity: identityService.IdentityRecord, ctx: SessionContext, method: SignInMethod = 'password') => {
  const memberships = await identityService.membershipsOf(identity.id);
  if (memberships.length === 0) throw new AppError(401, 'errors.invalid_credentials');
  const host = await resolveHost(ctx.origin);
  const pick = identityService.pickMembership(identity, memberships, host?.organization_id ?? null);
  if (pick.kind === 'choose') {
    const token = await issueChoice(identity.id, pick.options.map((o) => o.user_id));
    logEvent('auth.login.succeeded', { realm: 'clinic', method: 'password_choose' });
    const choice: ClinicChoice = { choose: { token, expires_in: CHOICE_TTL_SECONDS, memberships: pick.options } };
    return choice;
  }
  const user = await authRepository.findUserById(pick.userId);
  if (!user) throw new AppError(401, 'errors.invalid_credentials');
  return signIn(user, ctx, method);
};

/** Which door the session came through, as the log and the audit entry name it. */
type SignInMethod = 'password' | 'code' | 'recovery_code' | 'google';

/**
 * #754: Google sign-in - the identity Google vouched for, matched to an existing membership by its e-mail address.
 *
 * Nothing is created here, on purpose. An address no clinic holds is refused, so a Google account cannot open a clinic, cannot
 * create one, and cannot tell which clinics exist (an unknown address and an inactive account answer the same). It is a second
 * door to the same session the password opens - `openForIdentity` is the one that picks the membership - and the password route
 * is untouched.
 */
export const signInWithGoogle = async (email: string, ctx: SessionContext, meta: ResetMeta) => {
  const identity = await identityService.findByEmail(email);
  if (!identity || identity.status !== 'active') {
    logEvent('auth.login.failed', { realm: 'clinic', reason: 'unknown_account', ip: ctx.ip_address ?? null });
    throw new AppError(401, 'errors.google_account_unknown');
  }
  const result = await openForIdentity(identity, ctx, 'google');
  // A second step or a chooser has no screen in a redirect flow; the caller answers with the password route instead.
  if (!('challenge' in result) && !isChoice(result) && !isHandoff(result)) {
    const user = await authRepository.findUserById(result.user.id);
    if (user) await loginAudit(user, meta, 'with Google');
  }
  return result;
};

/** `POST /auth/choose` (§6 rule 29): the chooser's token and a membership it offered → the ordinary sign-in of that membership. */
export const chooseMembership = async (token: string, userId: string, ctx: SessionContext, meta: ResetMeta) => {
  const chosen = await consumeChoice(token, userId);
  const user = await authRepository.findUserById(chosen.userId);
  if (!user || user.identity_id !== chosen.identityId) throw new AppError(400, 'errors.choice_invalid', { code: 'choice_invalid' });
  const result = await signIn(user, ctx);
  if (!isChallenge(result) && !('handoff' in result)) await loginAudit(user, meta, 'after choosing this clinic');
  return result;
};

/** `GET /auth/memberships` (§6 rule 30): the person's openable memberships, for the account menu's *Switch clinic*. */
export const membershipsFor = async (actor: { id: string }) => {
  const user = await authRepository.findUserById(actor.id);
  if (!user) throw new AppError(401, 'errors.unauthorized');
  return identityService.openableChoices(user.identity_id, user.id);
};

/**
 * `POST /auth/switch` (§6 rule 30): another membership of the same person — this browser's current session ends, the
 * target's ordinary sign-in runs (its second factor unless this sign-in already proved the person's; a hand-over when the
 * target clinic has its own address). Never in a support session; recorded in both clinics.
 */
export const switchMembership = async (
  actor: { id: string; organization_id: string; branch_id: string; sid?: string },
  targetUserId: string,
  refreshToken: string | undefined,
  ctx: SessionContext,
  meta: ResetMeta
) => {
  if (actor.sid) throw new AppError(403, 'errors.support_session_read_only');
  const current = await authRepository.findUserById(actor.id);
  const target = await authRepository.findUserById(targetUserId);
  if (!current || !target || target.id === current.id || target.identity_id !== current.identity_id) throw new AppError(404, 'errors.membership_not_found');
  const session = refreshToken ? await authRepository.peekRefreshToken(refreshToken) : null;
  const factorProven = Boolean(session && session.user_id === current.id && session.factor);
  await assertCanSignIn(target);

  const challenge = await runAsOrganization(target.organization_id, () => mfaService.challengeKind(target.id));
  // A proven factor carries over to the person's other clinic; a factor still to be set up never does.
  const result = challenge && !(challenge === 'code' && factorProven)
    ? await issueFactorChallenge(target, challenge)
    : await completeOrHandOver(target, { ...ctx, factor: factorProven }, factorProven ? 'code' : 'password');

  if (refreshToken) await authRepository.revokeRefreshToken(refreshToken);
  await identityService.setLastMembership(target.identity_id, target.id);
  const entry = { entity_type: 'user', changes: null, action: 'update' as const, ...meta };
  await auditService.record({ ...entry, organization_id: actor.organization_id, branch_id: actor.branch_id, user_id: current.id, entity_id: current.id, description: 'auth.switch_out' });
  await auditService.record({ ...entry, organization_id: target.organization_id, branch_id: target.branch_id, user_id: target.id, entity_id: target.id, description: 'auth.switch_in' });
  logEvent('auth.login.succeeded', { realm: 'clinic', method: 'switch' });
  return result;
};

/**
 * 028 (research R5): a correct password either opens the session or, for a user who has a second factor (or must set one
 * up), answers with a challenge. The lock-out counters stay as they are until the second step succeeds, so a known
 * password does not reset the guess limit for the code.
 */
export const signIn = async (user: SessionUser, ctx: SessionContext, method: SignInMethod = 'password'): Promise<Awaited<ReturnType<typeof completeLogin>> | FactorChallenge | Handoff> => {
  await assertCanSignIn(user);
  const challenge = await runAsOrganization(user.organization_id, () => mfaService.challengeKind(user.id));
  if (challenge) return issueFactorChallenge(user, challenge, ctx);
  return completeOrHandOver(user, ctx, method);
};

/**
 * 034 (§6 rule 27, research R8): the end of a complete sign-in — the session, or, on another clinic's address, a
 * hand-over to the user's own (no session, no cookie on the wrong host).
 */
const completeOrHandOver = async (user: SessionUser, ctx: SessionContext, method: SignInMethod): Promise<Awaited<ReturnType<typeof completeLogin>> | Handoff> => {
  await assertCanSignIn(user);
  const handoff = await handoffFor(user, ctx.origin);
  if (handoff) {
    logEvent('auth.login.succeeded', { realm: 'clinic', method: `${method}_handoff` });
    return handoff;
  }
  return completeLogin(user, ctx, method);
};

/** `POST /auth/handoff/peek` (todo-later 652): who the code would sign in on this address - the name and the e-mail, for the *Continue* step; the code stays valid. */
export const describeHandoff = async (code: string, origin: string | null | undefined) => {
  const userId = await peekHandoff(code, origin);
  const user = await authRepository.findUserById(userId);
  if (!user || user.status !== 'active') throw new AppError(401, 'errors.handoff_invalid', { code: 'handoff_invalid' });
  return { name: `${user.first_name} ${user.last_name}`.trim(), name_ar: user.first_name_ar ? `${user.first_name_ar} ${user.last_name_ar ?? ''}`.trim() : null, email: user.email };
};

/** `POST /auth/handoff/redeem`: the hand-over code, on the address it was minted for, opens the session there. */
export const redeemHandoff = async (code: string, ctx: SessionContext, meta: ResetMeta) => {
  const userId = await consumeHandoff(code, ctx.origin);
  const user = await authRepository.findUserById(userId);
  if (!user || user.status !== 'active') throw new AppError(401, 'errors.handoff_invalid', { code: 'handoff_invalid' });
  const session = await completeLogin(user, ctx, 'handoff');
  await loginAudit(user, meta, 'after a hand-over from another clinic address');
  return session;
};

const issueFactorChallenge = async (user: { id: string; organization_id: string }, purpose: 'code' | 'factor_setup', ctx: SessionContext = {} as SessionContext): Promise<FactorChallenge> => {
  const challenge_token = await issueChallenge<ClinicChallenge>(CHALLENGE_NAMESPACE, { user_id: user.id, organization_id: user.organization_id, purpose, ...(ctx.remembered ? { remembered: true } : {}) });
  return { challenge: purpose, challenge_token, expires_in: CHALLENGE_TTL_SECONDS };
};

/**
 * Everything a sign-in does once the credentials are proven: an inactive account is refused, the lockout counters
 * clear, `last_login_at` moves and the session opens. Shared by `loginUser` and the development-only quick login
 * (modules/dev), so both hand out exactly the same session.
 */
/**
 * 027 (MVP v1.22 §25 P11): a cancelled organisation lets only its Owners sign in (everyone else: 403
 * `errors.organization_cancelled`); every other status lets everyone in (a suspended clinic is read-only, not locked).
 */
const assertTenantAllowsSignIn = (user: { id: string; organization_id: string }): Promise<void> =>
  runAsOrganization(user.organization_id, async () => {
    const status = await statusOf(user.organization_id);
    // 034 (§25 L10): a deleted organisation lets nobody in.
    if (status === 'deleted') throw new AppError(403, 'errors.organization_deleted');
    if (status !== 'cancelled') return;
    const roles = await permissionService.rolesOfUser(user.id);
    if (!canSignIn(status, roles.includes('owner'))) throw new AppError(403, 'errors.organization_cancelled');
  });

const assertCanSignIn = async (user: SessionUser): Promise<void> => {
  if (user.status !== 'active') {
    throw new AppError(403, 'errors.account_inactive');
  }
  await assertTenantAllowsSignIn(user);
};

/** The session itself — no second step (the development-only quick login and the end of a completed challenge). */
export const completeLogin = async (user: SessionUser, ctx: SessionContext, method: SignInMethod | 'quick_dev' | 'handoff' = 'password') => {
  await assertCanSignIn(user);

  // 035: the lock-out and the last sign-in are the person's; the membership keeps its own `last_login_at` too.
  await Promise.all([
    authRepository.clearLoginFailures(user.identity_id),
    authRepository.updateLastLogin(user.id),
    identityService.touchLogin(user.identity_id, user.id),
  ]);

  logEvent('auth.login.succeeded', { realm: 'clinic', method });
  return openSession(user, { ...ctx, factor: Boolean(ctx.factor) || method === 'code' || method === 'recovery_code' });
};

export interface RefreshResult {
  /** The session payload (no `refreshToken` leaked to a caller that forgets to strip it — see below). */
  session: Awaited<ReturnType<typeof openSession>>;
  /** `true`: a new cookie must be set. `false`: the grace path answered without rotating (026 R3/R4/D3). */
  rotated: boolean;
}

/**
 * Rotation with a grace window and reuse detection (026 R3, R4, FR-004):
 *  1. the presented token is found and consumed — and in the same atomic step marked as rotated (grace + spent) —
 *     → rotate: issue a fresh pair and return the new session with `rotated: true` (the controller sets the new cookie).
 *  2. not found, but still within the grace window of its own rotation → another tab already won the race; answer
 *     with a fresh access token under the *same* session, `rotated: false` (no new Set-Cookie — the browser
 *     already holds the winning tab's cookie).
 *  3. not found, grace expired, but it was spent → presented again well after rotation: theft. Revoke every
 *     session of the user and refuse.
 *  4. never existed (or already fully expired): refuse.
 */
/** 034 (§25 L14, defence in depth): a session never refreshes on another clinic's address. */
const assertRightHost = async (user: { organization_id: string }, ctx: SessionContext): Promise<void> => {
  if (await isForeignHost(ctx.origin, user.organization_id)) throw new AppError(401, 'errors.wrong_host', { code: 'wrong_host' });
};

/** SEC-05: the 12-hour cap counts from the sign-in and the idle marker from the last real request; a refresh renews neither. */
const assertSessionAlive = async (session: { sid?: string; started_ms?: number; remembered?: boolean }): Promise<void> => {
  if (session.started_ms !== undefined && Date.now() - session.started_ms > sessionLimits(session.remembered).absolute * 1000) {
    if (session.sid) await authRepository.endIdle(session.sid);
    throw new AppError(401, 'errors.session_expired', { code: 'session_expired' });
  }
  if (session.sid && !(await authRepository.hasIdle(session.sid))) throw new AppError(401, 'errors.session_idle', { code: 'session_idle' });
};

export const refreshSession = async (refreshToken: string, ctx: SessionContext): Promise<RefreshResult> => {
  // C2-09: everything that can refuse the refresh is checked on the unspent token first - a wrong address, an inactive
  // account or an expired session never spends the cookie (the right address can still use it).
  const peeked = await authRepository.peekRefreshToken(refreshToken);
  if (peeked) {
    const owner = await authRepository.findUserById(peeked.user_id);
    if (!owner || owner.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
    await assertRightHost(owner, ctx);
    await assertTenantAllowsSignIn(owner);
    await assertSessionAlive(peeked);
  }

  const consumed = await authRepository.consumeRefreshToken(refreshToken);
  if (consumed) {
    const user = await authRepository.findUserById(consumed.user_id);
    if (!user || user.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
    await assertRightHost(user, ctx);
    await assertTenantAllowsSignIn(user);
    await assertSessionAlive(consumed);
    const session = await openSession(user, { ...ctx, factor: Boolean(consumed.factor), sid: consumed.sid, started_ms: consumed.started_ms, remembered: consumed.remembered });
    return { session, rotated: true };
  }

  const grace = await authRepository.findGrace(refreshToken);
  if (grace) {
    const user = await authRepository.findUserById(grace.user_id);
    if (!user || user.status !== 'active') throw new AppError(401, 'errors.invalid_refresh_token');
    // C2-10: the grace window answers a second tab, never a session that was revoked after the rotation.
    const revokedAt = await authRepository.revokedBefore(user.id);
    if (revokedAt !== null && (grace.at === undefined || revokedAt >= grace.at)) throw new AppError(401, 'errors.session_revoked');
    await assertRightHost(user, ctx);
    await assertTenantAllowsSignIn(user);
    await assertSessionAlive(grace);
    const session = await openSession(user, { ...ctx, sid: grace.sid, started_ms: grace.started_ms, remembered: grace.remembered });
    return { session, rotated: false };
  }

  const usedBy = await authRepository.findUsedBy(refreshToken);
  if (usedBy) {
    await revokeUser(usedBy);
    logEvent('auth.session.reused', { realm: 'clinic' });
    throw new AppError(401, 'errors.session_reused');
  }

  throw new AppError(401, 'errors.invalid_refresh_token');
};

/** 027: seconds a person stays locked out after repeated failures (0 = not locked) — the console's staff list shows it.
 * 035: the lock is the person's — pass the membership's `identity_id`. */
export const lockRemainingSeconds = (identityId: string): Promise<number> => authRepository.lockRemainingSeconds(identityId);

/** 027 (T067): `GET /auth/status` — the organisation's status and this user's banner, for the clinic app to re-read cheaply. */
export const tenantStatusFor = async (user: { id: string; organization_id: string }, language: 'en' | 'ar' = 'en') => {
  const status = await statusOf(user.organization_id);
  const roles = await permissionService.rolesOfUser(user.id);
  const [brief, entitlements] = await Promise.all([authRepository.findOrganizationBrief(user.organization_id), entitlementService.resolve(user.organization_id)]);
  return {
    organization: {
      id: user.organization_id,
      status,
      banner: bannerOf(status, roles.includes('owner'), { cause: brief?.status_cause, endsAt: brief?.trial_ends_at }),
      plan: brief?.plan ?? null,
      trial_ends_at: brief?.trial_ends_at ?? null,
      trial_days_left: status === 'trialing' ? trialDaysLeft(brief?.trial_ends_at) : null,
    },
    // 028 US14 (FR-064): the critical announcements the status banner shows, in the reader's language.
    announcements: await announcementService.criticalFor({ id: user.id, organization_id: user.organization_id, language, roles }),
    ...entitlementPayload(entitlements),
  };
};

/** 026 (R6, D4): ends every session of this membership and makes its current access token refused on its next use. */
export const revokeUser = async (userId: string): Promise<void> => {
  await Promise.all([authRepository.revokeAllRefreshTokens(userId), authRepository.markRevokedBefore(userId)]);
};

/** 035 (§6 rule 31): ends every session of every membership of the person (a password change or reset). */
export const revokeIdentity = async (identityId: string): Promise<void> => {
  for (const m of await identityService.membershipsOf(identityId)) await revokeUser(m.id);
};

/**
 * C1-17: whether the clinic session that minted a one-time link is still live - not signed out, not idle, not revoked since (a password change,
 * "sign out everywhere", a deactivation). The link itself travels without the session's bearer token, so this is what ties it back to the session.
 */
export const sessionIsLive = async (userId: string, ses: string | undefined, mintedAtMs: number): Promise<boolean> => {
  if (ses && !(await authRepository.hasIdle(ses))) return false;
  const revokedAt = await authRepository.revokedBefore(userId);
  return revokedAt === null || mintedAtMs >= revokedAt;
};

/**
 * Idempotent (026 D2): reads the cookie's session without rotating it; a missing/unknown cookie changes nothing
 * and audits nothing. Returns the affected user's id so the controller can record the audit entry (the route has
 * no JWT to resolve an actor from — 026 R2) — `null` when there was nothing to revoke.
 */
export const logout = async (refreshToken: string | undefined, all: boolean, origin?: string | null): Promise<{ userId: string; organizationId: string; branchId: string } | null> => {
  if (!refreshToken) return null;
  const session = await authRepository.peekRefreshToken(refreshToken);
  if (!session) return null;
  // C2-09: signing out of EVERY device is asked for on the clinic's own address only (a single sign-out only ends the cookie that was sent).
  if (all && (await isForeignHost(origin, session.organization_id))) throw new AppError(401, 'errors.wrong_host', { code: 'wrong_host' });
  if (all) await revokeUser(session.user_id);
  else await authRepository.revokeRefreshToken(refreshToken);
  if (session.sid) await authRepository.endIdle(session.sid);
  logEvent('auth.logout', { realm: 'clinic', all_devices: all });
  return { userId: session.user_id, organizationId: session.organization_id, branchId: session.branch_id };
};

/**
 * C2-07: how long a forgot-password request takes at least. The work for a real account (memberships, a token in Redis, the clinic's address) is a few
 * database round trips the unknown-address path does not make; answering both no sooner than this floor hides the difference. 0 under test.
 */
let forgotPasswordFloorMs = isTest ? 0 : 250;
export const setForgotPasswordFloor = (ms: number): void => {
  forgotPasswordFloorMs = ms;
};

/** Always succeeds from the caller's point of view; sends a single-use link for active accounts only - and takes the same time either way (C2-07). */
export const forgotPassword = async (email: string, t: Translate) => {
  const started = Date.now();
  try {
    await forgotPasswordWork(email, t);
  } finally {
    const left = forgotPasswordFloorMs - (Date.now() - started);
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  }
};

const forgotPasswordWork = async (email: string, t: Translate) => {
  // 035 (§6 rule 31): the password is the person's; the link opens the clinic they would sign in to (last used first).
  const identity = await identityService.findByEmail(email);
  if (!identity || identity.status !== 'active') return;
  const openable = (await identityService.membershipsOf(identity.id)).filter(identityService.isOpenable);
  const membership = openable.find((m) => m.id === identity.last_membership_id) ?? openable[0];
  const user = membership ? await authRepository.findUserById(membership.id) : null;
  if (!user || user.status !== 'active') return;
  // 064: a person the clinic holds without an e-mail has no address to send a link to — their clinic's Owner sets the password.
  if (!user.email) return;
  // 027: a link is sent only to someone who could sign in (a cancelled clinic's non-Owners get the same neutral answer).
  if (!(await maySignIn(user))) return;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  // 034 (§25 L16): the link opens the user's clinic address.
  const link = `${await appUrlFor(user.organization_id)}/reset-password?token=${token}`;
  const name = `${user.first_name} ${user.last_name}`;
  const text = [t('mail.reset_greeting', { name }), '', t('mail.reset_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link, '', t('mail.reset_ignore')].join('\n');
  // Audit 2026-10-19 (AUD-05): not awaited — waiting for the mail server only for real accounts told them apart by time.
  void sendMail({ to: user.email, subject: t('mail.reset_subject'), text, kind: 'reset' }).catch((err: unknown) =>
    logger.warn('Password-reset e-mail failed', { error: (err as Error).message })
  );
};

/** 027 (P28): a reset link sent on a support administrator's request. No per-address limit; it goes only to the user's own e-mail. */
export const sendResetLink = async (user: { id: string; email: string | null; first_name: string; last_name: string; organization_id?: string }, t: Translate) => {
  // 064: nothing to send it to without an address.
  if (!user.email) return;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${await appUrlFor(user.organization_id)}/reset-password?token=${token}`;
  const text = [t('mail.reset_greeting', { name: `${user.first_name} ${user.last_name}` }), '', t('mail.reset_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link, '', t('mail.reset_ignore')].join('\n');
  await sendMail({ to: user.email, subject: t('mail.reset_subject'), text, kind: 'reset' });
};

/** 027 (P28): lifts a sign-in lock and the failure count (035: the person's — in every clinic of the person). */
export const unlock = async (userId: string): Promise<unknown> => {
  const identityId = await identityService.identityIdOf(userId);
  return identityId ? authRepository.clearLoginFailures(identityId) : null;
};

/**
 * 027 (MVP v1.22 §25 P15): the welcome mail of a clinic created from the console — a single-use set-password link in the
 * clinic's language. No password travels anywhere; the same reset-token flow signs the Owner in afterwards.
 */
export const sendSetPasswordLink = async (user: { id: string; email: string | null; first_name: string; last_name: string; organization_id?: string }, t: Translate) => {
  // 064: nothing to send it to without an address.
  if (!user.email) return;
  const token = opaqueToken();
  await authRepository.saveResetToken(token, user.id);
  const link = `${await appUrlFor(user.organization_id)}/reset-password?token=${token}`;
  const text = [t('mail.welcome_greeting', { name: `${user.first_name} ${user.last_name}` }), '', t('mail.welcome_body', { minutes: env.PASSWORD_RESET_TTL_MINUTES }), link].join('\n');
  await sendMail({ to: user.email, subject: t('mail.welcome_subject'), text, kind: 'welcome' });
};

const maySignIn = (user: { id: string; organization_id: string }): Promise<boolean> =>
  runAsOrganization(user.organization_id, async () => {
    const status = await statusOf(user.organization_id);
    if (status === 'deleted') return false;
    if (status !== 'cancelled') return true;
    return canSignIn(status, (await permissionService.rolesOfUser(user.id)).includes('owner'));
  });

export interface ResetMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Single-use link: sets the password, signs every device out, and (active accounts) opens a fresh session (015 R4). */
export const resetPassword = async (token: string, newPassword: string, ctx: SessionContext, meta: ResetMeta) => {
  const userId = await authRepository.consumeResetToken(token);
  if (!userId) throw new AppError(400, 'errors.invalid_reset_token');
  const resetUser = await authRepository.findUserById(userId);
  if (!resetUser || !(await maySignIn(resetUser))) throw new AppError(400, 'errors.invalid_reset_token');
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  // 035 (§6 rule 31): the person's password — every session of every membership ends, the person's lock-out lifts.
  await identityService.setPassword(resetUser.identity_id, password_hash);
  logEvent('auth.password.reset', { realm: 'clinic' });
  // A password change signs every device out (FR-006/FR-005) and lifts any lockout.
  await Promise.all([revokeIdentity(resetUser.identity_id), authRepository.clearLoginFailures(resetUser.identity_id)]);

  return signInAfterPasswordSet(userId, ctx, meta, 'password_reset');
};

/**
 * After a password was set by a single-use link — a reset (015 R4), an accepted invitation or a verified sign-up (031,
 * §6 rule 25, §26 G21): records the change and, for an active account, opens a session — or first asks for the second
 * factor when the user has, or must set up, one (028 FR-033). `null` for an account that may not sign in.
 */
export const signInAfterPasswordSet = async (
  userId: string, ctx: SessionContext, meta: ResetMeta, description: string,
  // #694: the profile's capabilities, read per call like `challengeKind` and `isRequired` do. The route passes nothing and gets the running
  // installation's; a case that still exercises the second step passes a literal, which is what keeps the old assertion reachable after the
  // capability went off.
  able: DeploymentCapabilities = capabilitiesOf(env)
) => {
  const user = await authRepository.findUserById(userId);
  if (!user) return null;
  const entry = { organization_id: user.organization_id, branch_id: user.branch_id, user_id: user.id, entity_type: 'user', entity_id: user.id, changes: null, ...meta };
  await auditService.record({ ...entry, action: 'update', description });
  if (user.status !== 'active') return null;

  // 028 (FR-033): never a session for someone who has — or must set up — a second factor without that step.
  const challenge = await runAsOrganization(user.organization_id, () => mfaService.challengeKind(user.id, able));
  if (challenge) return issueFactorChallenge(user, challenge);

  await Promise.all([authRepository.updateLastLogin(user.id), identityService.touchLogin(user.identity_id, user.id)]);
  const session = await openSession(user, ctx);
  await auditService.record({ ...entry, action: 'login', description: auditService.describe('login', 'user', user.id) });
  return session;
};

/** 031 (§6 rule 25) / 035 (rule 28): whether a person with this e-mail exists — then they are invited, never re-created. */
export const emailInUse = async (email: string): Promise<boolean> => Boolean(await identityService.findByEmail(email));

/** 031: the user behind an invitation link — found across organisations, as a reset link's user is. */
export const userForInvitation = async (id: string) => {
  const user = await authRepository.findUserById(id);
  return user ? { id: user.id, organization_id: user.organization_id, status: user.status, identity_id: user.identity_id } : null;
};

/** FR-005a: the signed-in user changes their own password — keeps the caller's session, ends every other one. */
export const changePassword = async (
  actor: { id: string; email: string | null; branch_id: string; organization_id: string },
  currentPassword: string,
  newPassword: string,
  ctx: SessionContext,
  meta: ResetMeta
) => {
  const user = await authRepository.findUserById(actor.id);
  if (!user) throw new AppError(401, 'errors.unauthorized');
  // 035 (§6 rule 31): the person's password — checked and changed on the identity, every clinic of the person follows.
  const identity = await identityService.findById(user.identity_id);
  if (!identity) throw new AppError(401, 'errors.unauthorized');
  await assertCurrentPassword(identity, currentPassword);
  if (identity.password_hash && (await bcrypt.compare(newPassword, identity.password_hash))) {
    throw new AppError(422, 'validation.password_weak', [{ field: 'new_password', key: 'validation.password_weak' }]);
  }
  const password_hash = await bcrypt.hash(newPassword, HASH_ROUNDS);
  await identityService.setPassword(identity.id, password_hash);
  // Ends every *other* session (in every clinic of the person); the caller gets a fresh pair below so their own continues.
  await revokeIdentity(identity.id);
  await authRepository.clearLoginFailures(identity.id);

  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    entity_type: 'user',
    entity_id: actor.id,
    action: 'update',
    description: auditService.describe('update', 'user', actor.id),
    changes: { password_changed: { before: null, after: true } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

  const refreshed = await authRepository.findUserById(actor.id);
  return openSession(refreshed!, ctx);
};

/**
 * The signed-in person's current password, for a change of password or sign-in e-mail (§6 rules 31, 33): a wrong one
 * counts towards the person's lock-out like a wrong sign-in.
 */
export const assertCurrentPassword = async (identity: identityService.IdentityRecord, currentPassword: string): Promise<void> => {
  const lockedFor = await authRepository.lockRemainingSeconds(identity.id);
  if (lockedFor > 0) throw accountLocked(lockedFor);
  // C2-06 (AUD-22 pattern): the attempt is counted before the password is checked, so a parallel burst past the limit is
  // refused unchecked; a right password gives its slot back.
  const failures = await authRepository.recordLoginFailure(identity.id);
  if (failures > env.LOGIN_MAX_FAILURES) {
    await authRepository.lockAccount(identity.id);
    throw accountLocked(env.LOGIN_LOCK_MINUTES * 60);
  }
  const matches = identity.password_hash ? await bcrypt.compare(currentPassword, identity.password_hash) : false;
  if (!matches) {
    if (failures >= env.LOGIN_MAX_FAILURES) await authRepository.lockAccount(identity.id);
    throw new AppError(400, 'errors.current_password_wrong', [{ field: 'current_password', key: 'errors.current_password_wrong' }]);
  }
  await authRepository.releaseLoginAttempt(identity.id);
};

// ---- 028 (research R5): the second step of a sign-in -------------------------------------------------------------------

const loginAudit = (user: SessionUser, meta: ResetMeta, how: string) =>
  auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    entity_type: 'user',
    entity_id: user.id,
    changes: null,
    action: 'login',
    description: `${auditService.describe('login', 'user', user.id)} ${how}`,
    ...meta,
  });

/** The challenge's user, still active; anything else (unknown, spent, wrong step, deactivated since) is one answer. */
const challengeUser = async (token: string, purpose: 'code' | 'factor_setup'): Promise<SessionUser & { remembered?: boolean }> => {
  const found = await findChallenge<ClinicChallenge>(CHALLENGE_NAMESPACE, token);
  if (!found || found.purpose !== purpose) throw new AppError(401, 'errors.challenge_invalid');
  const user = await authRepository.findUserById(found.user_id);
  if (!user || user.status !== 'active') throw new AppError(401, 'errors.challenge_invalid');
  // The box was ticked before the second step existed; the session it opens still has to know.
  return Object.assign(user, { remembered: found.remembered === true });
};

/** `POST /auth/factor/verify`: a code or a recovery code completes the sign-in. */
export const verifyFactor = async (token: string, input: { code?: string; recovery_code?: string }, ctx: SessionContext, meta: ResetMeta) => {
  const user = await challengeUser(token, 'code');
  await takeAddressSlot(ctx);
  try {
    await runAsOrganization(user.organization_id, () => mfaService.verifyForSignIn(user.id, input));
  } catch (err) {
    if (err instanceof AppError && err.messageKey === 'errors.mfa_code_invalid') {
      logEvent('auth.login.failed', { realm: 'clinic', reason: 'factor_failed', ip: ctx.ip_address ?? null });
    } else {
      await releaseAddressSlot(ctx);
    }
    throw err;
  }
  await releaseAddressSlot(ctx);
  await deleteChallenge(CHALLENGE_NAMESPACE, token);
  const session = await completeOrHandOver(user, { ...ctx, remembered: user.remembered }, input.recovery_code ? 'recovery_code' : 'code');
  if (!('handoff' in session)) await loginAudit(user, meta, input.recovery_code ? 'with a recovery code' : 'with a second-factor code');
  return session;
};

/** `POST /auth/factor/setup` with a challenge: the secret and its `otpauth://` URI for a user who must set a factor up. */
export const startFactorSetup = async (token: string) => {
  const user = await challengeUser(token, 'factor_setup');
  return runAsOrganization(user.organization_id, () => mfaService.beginEnrolment(user.id));
};

/** `POST /auth/factor/confirm` with a challenge: the first code activates the factor, shows the recovery codes once and signs in. */
export const confirmFactorSetup = async (token: string, code: string, ctx: SessionContext, meta: ResetMeta) => {
  const user = await challengeUser(token, 'factor_setup');
  let codes: { recovery_codes: string[] };
  await takeAddressSlot(ctx);
  try {
    codes = await runAsOrganization(user.organization_id, () => mfaService.confirmEnrolment(user.id, code, meta));
  } catch (err) {
    if (!(err instanceof AppError && err.messageKey === 'errors.mfa_code_invalid')) await releaseAddressSlot(ctx);
    throw err;
  }
  await releaseAddressSlot(ctx);
  await deleteChallenge(CHALLENGE_NAMESPACE, token);
  const enrolled = (await authRepository.findUserById(user.id)) as SessionUser;
  const session = await completeOrHandOver(enrolled, { ...ctx, remembered: user.remembered }, 'code');
  if (!('handoff' in session)) await loginAudit(enrolled, meta, 'after setting up a second factor');
  return { session, recovery_codes: codes.recovery_codes };
};

/**
 * Development only (owner request 2026-10-24): *Skip for now* on the factor set-up step — the challenge's sign-in completes
 * without a factor, so a local walk need not scan a code. Reached solely through the dev router (NODE_ENV=development with
 * DEV_QUICK_LOGIN, loopback only — `modules/dev`); the person is asked again at the next sign-in.
 */
export const skipFactorSetupInDevelopment = async (token: string, ctx: SessionContext, meta: ResetMeta) => {
  const user = await challengeUser(token, 'factor_setup');
  await deleteChallenge(CHALLENGE_NAMESPACE, token);
  const session = await completeLogin(user, ctx, 'quick_dev');
  await loginAudit(user, meta, 'skipping the second factor set-up (development only)');
  return session;
};
