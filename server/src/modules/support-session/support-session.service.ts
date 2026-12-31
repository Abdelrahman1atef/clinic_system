import crypto from 'crypto';
import i18next from 'i18next';
import type { PlatformRole, SupportSessionEndReason, SupportSessionMode, SupportSessionStatus } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import redis, { redisConfigured } from '../../config/redis';
import { platformCan } from '../../config/platform-permissions';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { sendMail } from '../../shared/mailer';
import { canMoveSupportSession, PENDING_EXPIRY_MINUTES } from '../../shared/support-session-status';
import { runAsOrganization } from '../../shared/request-context';
import * as auditService from '../audit/audit.service';
import * as authService from '../auth/auth.service';
import * as notificationService from '../notification/notification.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as repo from './support-session.repository';
import { logEvent } from '../../shared/log/events';

/**
 * 028 (US8, MVP v1.23 section 25 P45-P52, research R6): time-boxed support sessions. A platform operator asks to act as one
 * clinic user; the clinic's `support_access` setting and the mode decide whether an Owner must approve first. The console then
 * receives a single-use hand-off code, the clinic app exchanges it for a short-lived token (no refresh token, no cookie),
 * and every request with that token is checked against the session row (cached for 5 seconds) until it ends.
 */
const HANDOFF_TTL_SECONDS = 60;
const CACHE_TTL_SECONDS = 5;
const handoffKey = (code: string) => `support:handoff:${crypto.createHash('sha256').update(code).digest('hex')}`;
const cacheKey = (sid: string) => `support-session:${sid}`;

export interface Actor {
  id: string;
  role: PlatformRole;
  name: string;
}

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

export interface StartInput {
  user_id: string;
  mode: SupportSessionMode;
  ticket_reference: string;
  reason: string;
  minutes: number;
}

type Row = repo.SessionRow;

const personName = (u: { first_name: string; last_name: string }) => `${u.first_name} ${u.last_name}`;

/** The session as the console and the clinic page see it - no patient data, no credentials. */
export const present = (s: Row) => ({
  id: s.id,
  organization: { id: s.organization.id, name: s.organization.name, name_ar: s.organization.name_ar },
  operator: { id: s.platform_admin.id, name: s.platform_admin.name },
  target_user: { id: s.target_user.id, name: personName(s.target_user) },
  mode: s.mode,
  ticket_reference: s.ticket_reference,
  reason: s.reason,
  minutes: s.minutes,
  status: s.status,
  requested_at: s.requested_at,
  started_at: s.started_at,
  expires_at: s.expires_at,
  ended_at: s.ended_at,
  ended_by: s.ended_by,
});

/** Pending requests nobody answered within 30 minutes are expired, lazily before every read (and by the daily sweep). */
const expireStale = async (now: Date = new Date()): Promise<void> => {
  await repo.expirePending(new Date(now.getTime() - PENDING_EXPIRY_MINUTES * 60_000));
};

// ---- the two audit logs ---------------------------------------------------------------------------------------------------

const clinicAudit = (row: Row, entry: { user_id: string | null; impersonator_id: string | null; action: 'create' | 'update'; description: string; changes?: Record<string, { before: unknown; after: unknown }> | null }, meta: Meta | null) =>
  auditService.record({
    organization_id: row.organization_id,
    branch_id: null,
    user_id: entry.user_id,
    impersonator_id: entry.impersonator_id,
    support_session_id: row.id,
    action: entry.action,
    entity_type: 'support_session',
    entity_id: row.id,
    description: entry.description,
    changes: entry.changes ?? null,
    ip_address: meta?.ip_address ?? null,
    user_agent: meta?.user_agent ?? null,
  });

const platformAudit = (row: Row, action: string, changes: Record<string, unknown> | null, meta: Meta | null) =>
  platformAuditService.recordQuietly({
    platform_admin_id: row.platform_admin_id,
    action,
    target_type: 'support_session',
    target_id: row.id,
    organization_id: row.organization_id,
    reason: row.reason,
    outcome: 'success',
    changes: (changes ?? undefined) as never,
    ip_address: meta?.ip_address ?? null,
    user_agent: meta?.user_agent ?? null,
  });

// ---- notifying the Owners -----------------------------------------------------------------------------------------------

type Notice = 'support_session_started' | 'support_session_requested' | 'support_session_ended';

const notifyOwners = async (row: Row, notice: Notice, locale: string): Promise<void> => {
  const owners = await repo.findOwners(row.organization_id);
  if (owners.length === 0) return;
  const userName = personName(row.target_user);
  const params = { operator: row.platform_admin.name, mode: row.mode, minutes: row.minutes, ticket: row.ticket_reference };
  await runAsOrganization(row.organization_id, () =>
    notificationService.createForUsers(
      owners.map((o) => o.id),
      { organization_id: row.organization_id, type: 'system', title_key: `notification.${notice}.title`, body_key: `notification.${notice}.body`, params: { ...params, user: { name: userName, name_ar: null } }, action_url: '/admin/support-access', event_key: null }
    )
  );
  if (notice === 'support_session_ended') return;
  const t = i18next.getFixedT(locale === 'ar' ? 'ar' : 'en');
  const options = { ...params, user: userName, interpolation: { escapeValue: false } };
  for (const owner of owners) {
    // 064: a member the clinic holds without an address cannot be told by mail.
    if (!owner.email) continue;
    await sendMail({ to: owner.email, subject: t(`mail.${notice}_subject`, options), text: t(`mail.${notice}_body`, options), kind: notice });
  }
};

const notifyQuietly = (row: Row, notice: Notice, locale: string): void => {
  void notifyOwners(row, notice, locale).catch((err: unknown) => logger.warn('Could not notify the Owners of a support session', { id: row.id, error: (err as Error).message }));
};

// ---- the cache the per-request check reads --------------------------------------------------------------------------------

const bust = async (ids: readonly string[]): Promise<void> => {
  if (ids.length === 0) return;
  try {
    await redis.del(...ids.map(cacheKey));
  } catch (err) {
    logger.warn('Could not clear a support session cache entry', { error: (err as Error).message });
  }
};

// ---- start (platform) -------------------------------------------------------------------------------------------------------

/**
 * `POST /platform/tenants/:id/support-sessions` (P45, P46): validates the mode against the operator's role and the target
 * against the clinic, then creates the session - *pending* when an Owner must approve (a full session, or the clinic asks for
 * approval on every session), otherwise *active* from now.
 */
export const start = async (actor: Actor, organizationId: string, input: StartInput, meta: Meta) => {
  if (input.mode === 'full' ? !platformCan(actor.role, 'support:full') : !platformCan(actor.role, 'support:read_only')) throw forbidden('errors.platform_forbidden');
  const organization = await repo.findOrganization(organizationId);
  if (!organization) throw notFound('errors.not_found');
  if (organization.support_access === 'off') throw new AppError(403, 'errors.support_access_off');
  const target = await repo.findTarget(input.user_id);
  const isOwnerRole = !!target?.user_roles.some((r) => r.role.slug === 'owner');
  if (!target || target.organization_id !== organizationId || target.status !== 'active' || (input.mode === 'full' && isOwnerRole)) {
    throw new AppError(422, 'errors.support_target_invalid');
  }
  if ((await repo.findOwners(organizationId)).length === 0) throw conflict('errors.no_active_owner');

  const needsApproval = input.mode === 'full' || organization.support_access === 'approval_required';
  const now = new Date();
  const row = await repo.create({
    organization_id: organizationId,
    platform_admin_id: actor.id,
    target_user_id: target.id,
    mode: input.mode,
    ticket_reference: input.ticket_reference,
    reason: input.reason,
    minutes: input.minutes,
    status: needsApproval ? 'pending' : 'active',
    started_at: needsApproval ? null : now,
    expires_at: needsApproval ? null : new Date(now.getTime() + input.minutes * 60_000),
  });
  const event = needsApproval ? 'requested' : 'started';
  if (!needsApproval) logEvent('support_session.started', { session_id: row.id, mode: row.mode });
  clinicAudit(row, { user_id: null, impersonator_id: actor.id, action: 'create', description: `support_session.${event}` , changes: { status: { before: null, after: row.status } } }, meta);
  notifyQuietly(row, needsApproval ? 'support_session_requested' : 'support_session_started', organization.locale);
  return { session: present(row), event: event as 'requested' | 'started' };
};

/** `GET /platform/support-sessions`: sessions across clinics, newest first - metadata only. */
export const list = async (filters: { organization_id?: string; status?: SupportSessionStatus; platform_admin_id?: string }) => {
  await expireStale();
  return { items: (await repo.list(filters)).map(present) };
};

// ---- open (platform) and exchange (clinic) ----------------------------------------------------------------------------------

/** True while the session can still be used: active and not past its end. */
const liveNow = (row: Row, now: Date = new Date()): boolean => row.status === 'active' && !!row.expires_at && row.expires_at.getTime() > now.getTime();

/** `POST /platform/support-sessions/:id/open`: a 60-second, single-use code for the operator's own active session (P47). */
export const open = async (actor: Actor, id: string) => {
  const row = await repo.findById(id);
  if (!row) throw notFound('errors.not_found');
  if (row.platform_admin_id !== actor.id) throw forbidden('errors.platform_forbidden');
  if (!liveNow(row)) throw conflict('errors.support_session_not_active');
  // #370: the handoff code is the one part of a support session that has to live in a shared store for sixty seconds. A console forced on for a local
  // installation (`LOCAL_CONSOLE_ENABLED`) has no Redis to put it in, so the operator is told that plainly instead of the route answering with a 500.
  if (!redisConfigured()) throw new AppError(503, 'errors.support_session_no_store');
  const code = crypto.randomBytes(32).toString('base64url');
  await redis.set(handoffKey(code), row.id, 'EX', HANDOFF_TTL_SECONDS);
  return { row, url: `${env.CLIENT_URL.replace(/\/$/, '')}/support-session#code=${code}` };
};

/**
 * `POST /auth/support-session` (P47): consumes the code (`GETDEL` - used once, ever), re-checks the session, the operator and
 * the target, and answers with the acted-as user's login payload and a token that ends with the session.
 */
export const exchange = async (code: string, ctx: authService.SessionContext) => {
  if (!redisConfigured()) throw new AppError(503, 'errors.support_session_no_store');
  const id = await redis.getdel(handoffKey(code));
  if (!id) throw notFound('errors.route_not_found');
  const row = await repo.findById(id);
  if (!row || !liveNow(row) || row.platform_admin.status !== 'active' || row.target_user.status !== 'active') throw notFound('errors.route_not_found');
  const session = await authService.openSupportSession(row.target_user_id, { sid: row.id, imp: row.platform_admin_id, ro: row.mode === 'read_only', expires_at: row.expires_at as Date }, ctx);
  platformAudit(row, 'support_session.exchange', { client_address: ctx.ip_address ?? null }, { ip_address: ctx.ip_address ?? null, user_agent: ctx.user_agent });
  return {
    token: session.token,
    expires_in: session.expires_in,
    user: { ...session.user, support_session: { id: row.id, mode: row.mode, operator_name: row.platform_admin.name, ends_at: row.expires_at } },
    support: session.support,
  };
};

// ---- the per-request check ----------------------------------------------------------------------------------------------------

export interface LiveSession {
  id: string;
  organization_id: string;
  target_user_id: string;
  admin_id: string;
  mode: SupportSessionMode;
  expires_at: string;
}

interface Cached {
  ok: boolean;
  session?: LiveSession;
}

const endedError = () => new AppError(401, 'errors.support_session_ended');

/**
 * P48: the session behind a support token must be active, not past its end, with its operator still an active administrator
 * and its target still an active user. Cached for 5 seconds (an end clears it at once); a Redis failure falls back to the row.
 */
export const check = async (sid: string, claims: { id: string; organization_id: string; imp?: string }): Promise<LiveSession> => {
  let cached: Cached | null = null;
  try {
    const raw = await redis.get(cacheKey(sid));
    cached = raw ? (JSON.parse(raw) as Cached) : null;
  } catch {
    cached = null;
  }
  if (!cached) {
    const row = await repo.findById(sid);
    const ok = !!row && liveNow(row) && row.platform_admin.status === 'active' && row.target_user.status === 'active';
    cached = ok && row ? { ok, session: { id: row.id, organization_id: row.organization_id, target_user_id: row.target_user_id, admin_id: row.platform_admin_id, mode: row.mode, expires_at: (row.expires_at as Date).toISOString() } } : { ok: false };
    try {
      await redis.set(cacheKey(sid), JSON.stringify(cached), 'EX', CACHE_TTL_SECONDS);
    } catch {
      /* the next request reads the row again */
    }
  }
  const session = cached.session;
  if (!cached.ok || !session || new Date(session.expires_at).getTime() <= Date.now()) throw endedError();
  // The token must be the one this session issued (its claims match the row).
  if (session.target_user_id !== claims.id || session.organization_id !== claims.organization_id || (claims.imp && claims.imp !== session.admin_id)) throw endedError();
  return session;
};

// ---- ending ------------------------------------------------------------------------------------------------------------------------

const endedChanges = (reason: SupportSessionEndReason) => ({ status: { before: 'active', after: 'ended' }, ended_by: { before: null, after: reason } });

/**
 * `POST /platform/support-sessions/:id/end` (own operator or a platform owner) and the clinic's `end` (an Owner). The move is
 * conditional, so a second end, or the clock winning the race, answers 409.
 */
export const end = async (id: string, by: { kind: 'operator'; actor: Actor } | { kind: 'owner'; user_id: string; organization_id: string }, meta: Meta) => {
  const row = await repo.findById(id);
  if (!row || (by.kind === 'owner' && row.organization_id !== by.organization_id)) throw notFound('errors.not_found');
  if (by.kind === 'operator' && row.platform_admin_id !== by.actor.id && by.actor.role !== 'platform_owner') throw forbidden('errors.platform_forbidden');
  const reason: SupportSessionEndReason = by.kind === 'owner' ? 'owner' : 'operator';
  if (row.status !== 'active' || !canMoveSupportSession('active', 'ended') || !(await repo.moveStatus(id, ['active'], { status: 'ended', ended_at: new Date(), ended_by: reason }))) {
    throw conflict('errors.support_session_not_active');
  }
  await bust([id]);
  const ended = (await repo.findById(id)) as Row;
  logEvent('support_session.ended', { session_id: id, ended_by: reason });
  clinicAudit(ended, { user_id: by.kind === 'owner' ? by.user_id : null, impersonator_id: by.kind === 'operator' ? by.actor.id : null, action: 'update', description: `support_session.end`, changes: endedChanges(reason) }, meta);
  // An operator's own end is recorded by the platform audit middleware; an Owner's end is recorded here.
  if (by.kind === 'owner') {
    platformAudit(ended, 'support_session.end', { ended_by: reason }, meta);
    notifyQuietly(ended, 'support_session_ended', 'en');
  }
  return present(ended);
};

/** The clinic app's own *End session* (a support token ending itself). */
export const endOwn = async (sid: string, meta: Meta) => {
  const row = await repo.findById(sid);
  if (!row) throw notFound('errors.not_found');
  if (row.status !== 'active' || !(await repo.moveStatus(sid, ['active'], { status: 'ended', ended_at: new Date(), ended_by: 'operator' }))) throw endedError();
  await bust([sid]);
  const ended = (await repo.findById(sid)) as Row;
  logEvent('support_session.ended', { session_id: sid, ended_by: 'operator' });
  clinicAudit(ended, { user_id: ended.target_user_id, impersonator_id: ended.platform_admin_id, action: 'update', description: 'support_session.end', changes: endedChanges('operator') }, meta);
  platformAudit(ended, 'support_session.end', { ended_by: 'operator' }, meta);
};

/**
 * Ends every active session an event reaches (P48): the setting turning off (a clinic), the operator signing out, being
 * deactivated or changing role (an administrator), the target being deactivated (a user). Each is recorded in both logs.
 */
export const endAllFor = async (target: repo.EndTarget, reason: SupportSessionEndReason, meta: Meta | null = null): Promise<number> => {
  const ids = await repo.endActive(target, reason, new Date());
  if (ids.length === 0) return 0;
  await bust(ids);
  for (const id of ids) {
    const row = await repo.findById(id);
    if (!row) continue;
    logEvent('support_session.ended', { session_id: id, ended_by: reason });
    clinicAudit(row, { user_id: null, impersonator_id: row.platform_admin_id, action: 'update', description: 'support_session.end', changes: endedChanges(reason) }, meta);
    platformAudit(row, 'support_session.end', { ended_by: reason }, meta);
    notifyQuietly(row, 'support_session_ended', 'en');
  }
  return ids.length;
};

// ---- the Owner's side (clinic) ---------------------------------------------------------------------------------------------------

/** Sessions of one clinic, newest first, for the *Support access* page. */
export const listForOrganization = async (organizationId: string) => {
  await expireStale();
  return (await repo.list({ organization_id: organizationId }, 50)).map(present);
};

/** Approve or decline a pending request (P45). One row is one session: an approval cannot be reused. */
export const decide = async (organizationId: string, id: string, decision: 'approve' | 'decline', owner: { id: string }, meta: Meta) => {
  await expireStale();
  const row = await repo.findById(id);
  if (!row || row.organization_id !== organizationId) throw notFound('errors.not_found');
  const to = decision === 'approve' ? 'active' : 'declined';
  const now = new Date();
  const moved =
    row.status === 'pending' &&
    canMoveSupportSession('pending', to) &&
    (await repo.moveStatus(
      id,
      ['pending'],
      decision === 'approve'
        ? { status: 'active', approved_by_user_id: owner.id, approved_at: now, started_at: now, expires_at: new Date(now.getTime() + row.minutes * 60_000) }
        : { status: 'declined', declined_by_user_id: owner.id, declined_at: now }
    ));
  if (!moved) throw conflict('errors.support_session_not_pending');
  const updated = (await repo.findById(id)) as Row;
  clinicAudit(updated, { user_id: owner.id, impersonator_id: null, action: 'update', description: `support_session.${decision}`, changes: { status: { before: 'pending', after: to } } }, meta);
  platformAudit(updated, `support_session.${decision}`, { status: to }, meta);
  return present(updated);
};

// ---- the daily sweep ------------------------------------------------------------------------------------------------------------

export interface SweepResult {
  expired_requests: number;
  ended_sessions: number;
}

/** Part of the daily trial run: unanswered requests expire, and active sessions past their end are closed with `expiry`. */
export const sweep = async (now: Date = new Date()): Promise<SweepResult> => {
  const expired_requests = await repo.expirePending(new Date(now.getTime() - PENDING_EXPIRY_MINUTES * 60_000));
  const overdue = await repo.findOverdue(now);
  const ended_sessions = overdue.length ? await repo.endOverdue(overdue, now) : 0;
  await bust(overdue);
  for (const id of overdue) {
    const row = await repo.findById(id);
    if (!row || row.ended_by !== 'expiry') continue;
    clinicAudit(row, { user_id: null, impersonator_id: row.platform_admin_id, action: 'update', description: 'support_session.end', changes: endedChanges('expiry') }, null);
    platformAudit(row, 'support_session.end', { ended_by: 'expiry' }, null);
  }
  return { expired_requests, ended_sessions };
};
