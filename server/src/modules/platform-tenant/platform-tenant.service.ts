import { runAsOrganization } from '../../shared/request-context';
import { platformHeaders, type CsvTranslate } from '../../shared/platform-csv';
import * as specialtyService from '../specialty/specialty.service';
import * as leadService from '../lead/lead.service';
import { ENTERPRISE_PLAN_ID } from '../../shared/plan-defaults';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import i18next from 'i18next';
import type { OrganizationStatus, OrganizationType, PlatformRole, StatusCause } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, forbidden, notFound, validationError } from '../../shared/errors';
import { platformCan } from '../../config/platform-permissions';
import { bustStatus, trialDaysLeft } from '../../shared/tenant-status';
import { invalidatePrefix, platformKey, platformPrefix, remember } from '../../shared/cache';
import { toCsv } from '../../shared/csv';
import { errorsLastHour } from '../../shared/platform-errors';
import { queueCounts } from '../../shared/queue';
import * as repo from './platform-tenant.repository';
import * as mfaService from '../mfa/mfa.service';
import * as permissionService from '../permission/permission.service';
import * as clinicalCatalogService from '../clinical-catalog/clinical-catalog.service';
import * as communicationService from '../communication/communication.service';
import * as textSuggestionService from '../text-suggestion/text-suggestion.service';
import * as channelRepository from '../channel/channel.repository';
import * as branchService from '../branch/branch.service';
import * as serviceService from '../service/service.service';
import * as roleRepository from '../role/role.repository';
import * as subscriptionRepo from '../subscription/subscription.repository';
import * as subscriptionState from '../subscription/subscription.state';
import { withBillingLock } from '../subscription/billing-lock';
import * as userRepository from '../user/user.repository';
import * as identityService from '../identity/identity.service';
import * as authService from '../auth/auth.service';
import * as messageService from '../message/message.service';
import * as campaignService from '../campaign/campaign.service';
import * as usageService from '../usage/usage.service';
import * as entitlementService from '../entitlement/entitlement.service';
import * as limitService from '../limit/limit.service';
import { MODULES, SUB_FEATURES } from '../../config/modules';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as tenantDeletionService from '../tenant-deletion/tenant-deletion.service';
import { isReservedSlug } from '../tenant-address/tenant-address.service';
import * as hostsDirectory from '../platform-lifecycle/platform-lifecycle.hosts.repository';
import { NEW_CLINIC_FREE_FOLLOW_UPS, NEW_CLINIC_SERVICES_NEED_DIAGNOSIS } from '../organization/organization.constants';
import { vatDefaultsFor } from '../../shared/operating-countries';

/** MVP v1.22 §25 P1 / contracts/platform-api.md: the overview and the clinics list are cached for 60 seconds. */
const CACHE_TTL_SECONDS = 60;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
export const EXPORT_LIMIT = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Clears every cached platform read (called after a status, profile, plan or provisioning change). */
export const invalidateReads = (): Promise<void> => invalidatePrefix(platformPrefix());

// ---- the overview ------------------------------------------------------------------------------------------------------

const CHANNELS = ['whatsapp', 'sms', 'email'] as const;

export const overview = async (now: Date = new Date()) =>
  remember(platformKey('overview'), CACHE_TTL_SECONDS, async () => {
    const todayStart = usageService.utcDay(now);
    const [byStatus, created7, created30, messages, queues, errors, limitHealth, overridesEnding, trialsEnding, leadCounts] = await Promise.all([
      repo.countByStatusForPlatform(),
      repo.countCreatedSinceForPlatform(new Date(now.getTime() - 7 * DAY_MS)),
      repo.countCreatedSinceForPlatform(new Date(now.getTime() - 30 * DAY_MS)),
      repo.countMessagesSinceForPlatform(todayStart),
      queueCounts(),
      errorsLastHour(now),
      limitService.limitHealth(now),
      limitService.endingCount(14, now),
      repo.countTrialsEnding(new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS), new Date((Math.floor(now.getTime() / DAY_MS) + 7) * DAY_MS)),
      leadService.overviewCounts(now),
    ]);
    const statuses: OrganizationStatus[] = ['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'];
    return {
      by_status: Object.fromEntries(statuses.map((status) => [status, byStatus[status] ?? 0])),
      created_7d: created7,
      created_30d: created30,
      messages_today: Object.fromEntries(CHANNELS.map((channel) => [channel, messages[channel] ?? 0])),
      queues,
      errors_last_hour: errors,
      limits: limitHealth,
      overrides_ending: overridesEnding,
      trials_ending: trialsEnding,
      leads: leadCounts,
    };
  });

// ---- the clinics list ----------------------------------------------------------------------------------------------------

export interface ListQuery {
  q?: string;
  status?: OrganizationStatus;
  type?: OrganizationType;
  country?: string;
  page?: number;
  page_size?: number;
}

type RowRecord = repo.TenantRowRecord;

/** A list row as the API shows it: byte count as a number, timestamps as ISO strings. */
export const presentRow = (row: RowRecord) => ({
  id: row.id,
  name: row.name,
  name_ar: row.name_ar,
  slug: row.slug,
  type: row.type,
  country: row.country,
  status: row.status,
  branches: row.branches,
  active_users: row.active_users,
  patients: row.patients,
  messages_month: row.messages_month,
  storage_bytes: Number(row.storage_bytes),
  created_at: row.created_at,
  last_activity_at: row.last_activity_at,
});

const filtersOf = (q: ListQuery): repo.TenantFilters => ({ q: q.q, status: q.status, type: q.type, country: q.country });

const cacheDigest = (q: ListQuery): string => crypto.createHash('sha256').update(JSON.stringify([q.q ?? '', q.status ?? '', q.type ?? '', q.country ?? '', q.page ?? 1, q.page_size ?? DEFAULT_PAGE_SIZE])).digest('hex').slice(0, 24);

export const list = async (q: ListQuery) => {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, q.page_size ?? DEFAULT_PAGE_SIZE));
  return remember(platformKey('tenants', cacheDigest(q)), CACHE_TTL_SECONDS, async () => {
    const [rows, total] = await Promise.all([repo.listForPlatform(filtersOf(q), (page - 1) * pageSize, pageSize), repo.countForPlatform(filtersOf(q))]);
    return { items: rows.map(presentRow), total, page, page_size: pageSize };
  });
};

export const exportCsv = async (q: ListQuery, t?: CsvTranslate): Promise<Buffer> => {
  const rows = await repo.listForPlatform(filtersOf(q), 0, EXPORT_LIMIT);
  const headers = platformHeaders(t, 'clinics', ['name', 'name_ar', 'slug', 'type', 'country', 'status', 'branches', 'active_users', 'patients', 'messages_month', 'storage_bytes', 'created_at', 'last_activity_at']);
  return toCsv(
    rows.map((row) => ({ ...presentRow(row), created_at: row.created_at.toISOString(), last_activity_at: row.last_activity_at?.toISOString() ?? '' })),
    { headers, guardFormulas: true }
  );
};

// ---- one clinic ----------------------------------------------------------------------------------------------------------

const requireRow = async (id: string): Promise<RowRecord> => {
  const row = await repo.findRowForPlatform(id);
  if (!row) throw notFound('errors.organization_not_found');
  return row;
};

const requireTenant = async (id: string): Promise<void> => {
  if (!(await repo.exists(id))) throw notFound('errors.organization_not_found');
};

export const detail = async (id: string) => {
  const [row, profile, owners, planHistory, specialties] = await Promise.all([
    requireRow(id), repo.findProfile(id), repo.findOwners(id), repo.findPlanHistory(id), specialtyService.forOrganization(id),
  ]);
  return {
    tenant: {
      ...presentRow(row),
      email: profile?.email ?? null,
      phone: profile?.phone ?? null,
      currency: profile?.currency ?? null,
      timezone: profile?.timezone ?? null,
      locale: profile?.locale ?? null,
      plan: profile?.plan ?? null,
      specialties,
      plan_history: planHistory.map(({ platform_admin, ...h }) => ({ ...h, admin_name: platform_admin?.name ?? null })),
      status_changed_at: profile?.status_changed_at ?? null,
      status_cause: profile?.status_cause ?? 'operator',
      trial_ends_at: profile?.trial_ends_at ?? null,
      trial_days_left: row.status === 'trialing' ? trialDaysLeft(profile?.trial_ends_at) : null,
      owners: owners.map((o) => ({ name: `${o.first_name} ${o.last_name}`.trim(), email: o.email })),
    },
  };
};

/** Staff metadata only: name, e-mail, roles, status, last sign-in, locked — no phone, no clinical or personal detail. */
export const staff = async (id: string) => {
  await requireTenant(id);
  const [rows, forAll] = await Promise.all([repo.findStaff(id), repo.findMfaRequiredForAll(id)]);
  const items = await Promise.all(
    rows.map(async (u) => ({
      id: u.id,
      name: `${u.first_name} ${u.last_name}`.trim(),
      email: u.email,
      roles: u.user_roles.map((ur) => ur.role.slug),
      status: u.status,
      last_login_at: u.last_login_at,
      locked: (await authService.lockRemainingSeconds(u.identity_id)) > 0,
      // 028: the second factor — `on` once enrolled, `required` while one is still owed (a privileged grant or role, or the clinic's setting; C2-11), else `off`.
      factor: u.identity.mfa_enrolled_at ? 'on' : (await runAsOrganization(id, () => mfaService.isRequired({ id: u.id, organization: { mfa_required_for_all: forAll } }))) ? 'required' : 'off',
    }))
  );
  const byRole: Record<string, number> = {};
  for (const item of items) for (const slug of item.roles) byRole[slug] = (byRole[slug] ?? 0) + 1;
  return { by_role: byRole, items };
};

export const branches = async (id: string) => {
  await requireTenant(id);
  return { items: await repo.findBranches(id) };
};

/** 028 (T036): the clinic's module state with its sources (plan, override, specialty, flag) — no patient data. */
export const features = async (id: string) => {
  await requireTenant(id);
  const e = await entitlementService.resolve(id);
  const row = (key: string, kind: string) => ({
    key,
    kind,
    entitled: e.features.includes(key),
    read_only: e.readOnlyModules.includes(key),
    sources: e.sources[key],
  });
  return [...MODULES.map((m) => row(m.key, m.kind)), ...SUB_FEATURES.map((k) => row(k, 'sub_feature'))];
};

export const usage = async (id: string, from: Date, to: Date) => {
  await requireTenant(id);
  return { items: await usageService.rangeFor(id, from, to) };
};

export const statusHistory = async (id: string) => {
  await requireTenant(id);
  const rows = await repo.findStatusHistory(id);
  return {
    items: rows.map((r) => ({
      from_status: r.from_status,
      to_status: r.to_status,
      reason: r.reason,
      admin: r.platform_admin ? { id: r.platform_admin.id, name: r.platform_admin.name } : null,
      created_at: r.created_at,
    })),
  };
};

export const auditLogs = async (id: string, page = 1) => {
  await requireTenant(id);
  return platformAuditService.forOrganization(id, page);
};

// ---- the lifecycle: suspend, reactivate, cancel (MVP v1.22 §25 P10–P14) ------------------------------------------------

export type LifecycleAction = 'suspend' | 'reactivate' | 'cancel';

/** Statuses an action may start from. Repeating the current target status is a no-op, not an error. */
const FROM: Record<LifecycleAction, readonly OrganizationStatus[]> = {
  suspend: ['trialing', 'active', 'past_due'],
  reactivate: ['suspended', 'cancelled'],
  cancel: ['trialing', 'active', 'past_due', 'suspended'],
};
const TARGET: Record<LifecycleAction, OrganizationStatus> = { suspend: 'suspended', reactivate: 'active', cancel: 'cancelled' };

export interface LifecycleActor {
  id: string;
  role: PlatformRole;
}

/**
 * #1218: a cancellation ends the clinic's live subscription, under the clinic's billing lock and *before* the clinic's status moves.
 *
 * The order is the whole safety argument. If the status change fails after this, the clinic keeps access for a while and is charged nothing - a revenue leak
 * an operator retry closes. If it ran the other way round, a failure would leave a clinic the operator cancelled still being invoiced, which is the bug this
 * closes and the one that costs a customer money. `renew()` already skips any subscription that is not `active`, so ending the row is all it takes for the
 * billing run to leave the clinic alone.
 *
 * Already ended is a success: a second cancel click must not fail, and the route answers a repeated status as a no-op before it gets here.
 *
 * A live subscription in a status `applyCanceled` does not move (`incomplete`, say) is found, refused and logged, and the route carries on to cancel the clinic.
 * That is deliberate: an `incomplete` subscription was never billed for a period, `renew()` skips anything that is not `active`, and refusing the operator's
 * cancellation over a row that cannot charge anyone would be the wrong trade.
 *
 * The prepaid remainder is *recorded*, not computed: the period the clinic paid through and its plan go on the cancellation event, so whoever decides the
 * credit or refund has the fact in front of them. Executing it is the platform's `billing:refund` path, not something a cancel route invents.
 */
const endSubscriptionForCancellation = async (id: string, reason: string, actor: LifecycleActor): Promise<void> => {
  await withBillingLock(id, () =>
    runAsOrganization(id, async () => {
      const live = await subscriptionRepo.findLive(id);
      if (!live) return;
      const ended = await subscriptionState.applyCanceled(live, new Date(), { kind: 'operator', id: actor.id }, {
        // The operator owns the clinic's transition: it has a required reason and a platform admin id, and the subscription's own sync has neither.
        skipClinicSync: true,
        data: { cancel_reason: reason, paid_through: live.current_period_end?.toISOString() ?? null, plan_id: live.plan_id },
      });
      if (!ended) logger.warn('Cancellation found a live subscription that could not be ended', { organization_id: id, status: live.status });
    })
  );
};

/**
 * `POST /tenants/:id/{suspend|reactivate|cancel}`: one transition with a required reason. The change and its history row
 * are one transaction; afterwards the status cache is cleared (open sessions follow within the next request), queued
 * messages are skipped, and a cancellation also ends every non-Owner session and cancels running campaigns. Reactivating
 * a cancelled clinic needs `tenants:cancel` (owners); reactivating a suspended one `tenants:suspend`.
 */
export const changeStatus = async (id: string, action: LifecycleAction, reason: string, actor: LifecycleActor) => {
  const current = await repo.findStatusOf(id);
  if (!current) throw notFound('errors.organization_not_found');
  const target = TARGET[action];
  if (current === target) return detail(id); // repeating the current status changes nothing

  if (!FROM[action].includes(current)) throw new AppError(409, 'errors.status_transition_invalid');
  if (action === 'reactivate' && current === 'cancelled' && !platformCan(actor.role, 'tenants:cancel')) throw forbidden('errors.platform_forbidden');
  // 034 (§25 L7): a clinic whose content is being removed stays cancelled until the run ends.
  if (current === 'cancelled' && (await tenantDeletionService.isRunning(id))) throw new AppError(409, 'errors.deletion_running', { code: 'deletion_running' });

  // #1218: end the subscription first, so a clinic the operator cancels stops being billed even if the status change then fails.
  if (action === 'cancel') await endSubscriptionForCancellation(id, reason, actor);
  if (!(await moveStatus(id, current, target, reason, actor.id))) throw new AppError(409, 'errors.status_transition_invalid');
  return detail(id);
};

export interface MoveOptions {
  cause?: StatusCause;
  at?: Date;
  trialEndsAt?: Date | null;
}

/**
 * The one place a lifecycle status changes (operator actions and the daily trial job alike): the conditional update and its
 * history row, then the status and entitlement caches, the platform reads, and - for a suspension or cancellation - the
 * queued messages, campaigns and non-Owner sessions. `adminId` is null for the system. False when the status moved first.
 */
export const moveStatus = async (id: string, from: OrganizationStatus, to: OrganizationStatus, reason: string, adminId: string | null, options: MoveOptions = {}): Promise<boolean> => {
  // 034 (§25 L7): never out of `cancelled` while the clinic's content is being removed (a payment's callback included).
  if (from === 'cancelled' && to !== 'deleted' && (await tenantDeletionService.isRunning(id))) {
    logger.warn('Status change refused: the clinic is being deleted', { organization_id: id, from, to });
    return false;
  }
  if (!(await repo.applyStatusChange(id, from, to, reason, adminId, { cause: options.cause, at: options.at, trial_ends_at: options.trialEndsAt }))) return false;
  await bustStatus(id);
  await entitlementService.bust(id);
  await invalidateReads();
  if (to === 'suspended' || to === 'cancelled') await messageService.skipQueuedForOrganization(id);
  if (to === 'cancelled') {
    await campaignService.cancelAllForOrganization(id);
    for (const userId of await repo.findNonOwnerUserIds(id)) await authService.revokeUser(userId);
  }
  // 034 (§25 L7): a clinic that comes back keeps its data — an open deletion is cancelled.
  if (from === 'cancelled' && to !== 'deleted') await tenantDeletionService.cancelOnReactivation(id, adminId);
  return true;
};

// ---- trials (028 US6, MVP v1.23 section 25 P41-P43) -----------------------------------------------------------------------

export interface TrialExtension {
  days?: number;
  ends_at?: Date;
}

const trialEnded = (state: { status: OrganizationStatus; status_cause: StatusCause }): boolean =>
  state.status === 'trialing' || state.status === 'past_due' || (state.status === 'suspended' && state.status_cause === 'trial_ended');

/**
 * `POST /tenants/:id/extend-trial`: gives a trialing clinic more days, or brings a clinic whose trial just ended (past due,
 * or suspended by the trial job) back to `trialing`. `days` count from the later of now and the current end; `ends_at`
 * must lie in the future. An active or cancelled clinic, and one an operator suspended, cannot be extended (409).
 */
export const extendTrial = async (id: string, extension: TrialExtension, reason: string, actor: { id: string }, now: Date = new Date()) => {
  const state = await repo.findTrialState(id);
  if (!state) throw notFound('errors.organization_not_found');
  if (!trialEnded(state)) throw new AppError(409, 'errors.trial_not_extendable');
  const base = state.trial_ends_at && state.trial_ends_at > now ? state.trial_ends_at : now;
  const endsAt = extension.ends_at ?? new Date(base.getTime() + (extension.days ?? 0) * DAY_MS);
  if (endsAt <= now) throw validationError([{ field: 'ends_at', key: 'validation.invalid_value' }]);
  if (state.status === 'trialing') {
    await repo.setTrialEnd(id, endsAt);
    await bustStatus(id);
    await invalidateReads();
  } else if (!(await moveStatus(id, state.status, 'trialing', reason, actor.id, { trialEndsAt: endsAt, at: now }))) {
    throw new AppError(409, 'errors.trial_not_extendable');
  }
  return detail(id);
};

/**
 * `POST /tenants/:id/activate`: the clinic becomes a paying (`active`) one on the chosen plan, whatever state its trial was
 * in (trialing, past due, or suspended by the trial job). An operator's suspension is lifted only by *reactivate* (409 here).
 */
export const activate = async (id: string, planId: string, reason: string, actor: { id: string }) => {
  const state = await repo.findTrialState(id);
  if (!state) throw notFound('errors.organization_not_found');
  if (!trialEnded(state)) throw new AppError(409, 'errors.status_transition_invalid');
  const plan = await repo.findPlan(planId);
  if (!plan) throw notFound('errors.plan_not_found');
  if (plan.status === 'retired') throw new AppError(409, 'errors.plan_retired');
  if (!(await moveStatus(id, state.status, 'active', reason, actor.id, { trialEndsAt: null }))) throw new AppError(409, 'errors.status_transition_invalid');
  await changePlan(id, planId, reason, actor);
  // 028 US12 (FR-057): a linked lead becomes *won* when its clinic is activated.
  await leadService.markWon(id, actor.id);
  return detail(id);
};

// ---- assigning a plan (028 US3, MVP v1.23 §25 P34) -----------------------------------------------------------------------

/**
 * `PUT /tenants/:id/plan`: moves the clinic to another plan with a reason. A retired plan cannot be chosen; choosing the
 * plan the clinic already has changes nothing. The history row is written with the move; the entitlement cache is cleared
 * so the clinic's next request sees the new modules (limits are read live; the month's threshold notices are re-armed).
 */
export const changePlan = async (id: string, planId: string, reason: string, actor: { id: string } | null) => {
  const currentId = await repo.findPlanId(id);
  if (!currentId) throw notFound('errors.organization_not_found');
  const plan = await repo.findPlan(planId);
  if (!plan) throw notFound('errors.plan_not_found');
  if (currentId === planId) return { plan, history_entry: null };
  if (plan.status === 'retired') throw new AppError(409, 'errors.plan_retired');
  // 032: a subscription payment or a scheduled change moves the plan with no operator (actor null).
  const entry = await repo.applyPlanChange(id, currentId, planId, reason, actor?.id ?? null);
  if (!entry) throw new AppError(409, 'errors.stale_version');
  await entitlementService.bust(id);
  // The limits follow the plan at once (nothing is cached), and a clinic that moved plan gets its threshold notices afresh.
  await limitService.rearmNotices(id);
  await invalidateReads();
  return { plan, history_entry: entry };
};

// ---- creating a clinic (MVP v1.22 §25 P15, FR-010–FR-011) ----------------------------------------------------------------

export interface ProvisionInput {
  organization: {
    name: string; name_ar?: string | null; slug: string; type: OrganizationType; country: string; currency: string; timezone: string; locale: 'ar' | 'en';
  };
  branch: { name: string; code: string; country: string; phone?: string | null; city?: string | null };
  /**
   * D14: the console no longer hands over a typed password (`temporary_password`, §25 P61, is withdrawn) - the Owner gets the e-mailed link.
   * `is_provider` (049, MVP v1.47 §5 SR8, §25 P15): the Owner also treats patients — created with *Is provider*.
   */
  owner: { first_name: string; last_name: string; email: string; phone?: string | null; is_provider?: boolean | null };
  /** 028: start as a trial (status `trialing`, ends after TRIAL_DAYS, plan defaults to Clinic). */
  trial?: boolean;
  plan_id?: string;
  /** 028 US11: the clinic's specialties (default: Dentistry for a dental clinic). */
  specialties?: specialtyService.AssignmentInput[];
  /** 028 US12 (FR-057): the lead this clinic is made from - linked once the clinic exists. */
  lead_id?: string;
}

/** 031 (MVP v1.26 §26 G21, research R11): how a clinic is made other than from the console. */
export interface ProvisionOptions {
  /** Self-service sign-up: the Owner's password chosen at sign-up (bcrypt) — no set-password e-mail is sent. */
  ownerPasswordHash?: string;
  /** `signup` stamps `signup_at` and records the clinic as created by self-service sign-up (no operator). */
  source?: 'console' | 'signup';
}

/**
 * Creates a clinic complete: organisation (`active`, history `null -> active`), main branch, the system roles and §20
 * grants, the clinical catalogue, message templates and automations, the branch's default services, three channels that
 * start `not_connected` (so the boot step never puts a new clinic on the shared sender), and an Owner who gets a
 * set-password link in the clinic's language — no password is ever chosen or sent. All or nothing: if any step fails,
 * everything created so far is removed and the error is rethrown.
 */
export const provisionTenant = async (input: ProvisionInput, actor: { id: string; role: PlatformRole } | null, options: ProvisionOptions = {}) => {
  const signup = options.source === 'signup';
  const email = input.owner.email.trim().toLowerCase();
  // 034 (§25 L12): the address-name rules hold from the start — never reserved, never a name any clinic had.
  if (isReservedSlug(input.organization.slug)) throw validationError([{ field: 'organization.slug', key: 'errors.address_reserved' }]);
  if (await hostsDirectory.slugInUse(input.organization.slug)) throw new AppError(409, 'errors.slug_taken', [{ field: 'organization.slug', key: 'errors.slug_taken' }]);
  if (await repo.ownerEmailTaken(email)) throw new AppError(409, 'errors.owner_email_taken', [{ field: 'owner.email', key: 'errors.owner_email_taken' }]);

  const trial = input.trial === true;
  const plan = input.plan_id ? await repo.findPlan(input.plan_id) : trial ? await repo.findPlanByCode('clinic') : null;
  if ((input.plan_id || trial) && !plan) throw notFound('errors.plan_not_found');
  if (plan?.status === 'retired') throw new AppError(409, 'errors.plan_retired');
  const initialSpecialties = await specialtyService.resolveInitial(input.organization.type, input.specialties);
  if (input.lead_id) await leadService.requireConvertible(input.lead_id);
  const now = new Date();

  const organization = await repo.createOrganizationRow({
    name: input.organization.name.trim(),
    name_ar: input.organization.name_ar?.trim() || null,
    slug: input.organization.slug,
    type: input.organization.type,
    country: input.organization.country.toUpperCase(),
    currency: input.organization.currency.toUpperCase(),
    timezone: input.organization.timezone,
    locale: input.organization.locale,
    // Audit FIN-07 (D16): the country's standard VAT rate, and the citizen exemption only where it exists; confirmed by the Owner before the first issue (049).
    ...vatDefaultsFor(input.organization.country),
    status: trial ? 'trialing' : 'active',
    status_changed_at: now,
    trial_ends_at: trial ? new Date(now.getTime() + env.TRIAL_DAYS * DAY_MS) : null,
    plan_id: plan?.id ?? ENTERPRISE_PLAN_ID,
    // 052 (MVP v1.50 §5, §9 rule 23): one free follow-up per consultation until the Owner chooses otherwise.
    free_follow_ups: NEW_CLINIC_FREE_FOLLOW_UPS,
    // Owner 2026-10-30 (MVP v1.53 §5): no service without a diagnosis first.
    services_need_diagnosis: NEW_CLINIC_SERVICES_NEED_DIAGNOSIS,
    ...(signup ? { signup_at: now } : {}),
  });
  try {
    // 028: everything after the organisation row is that organisation's own data — written under its policies.
    return await runAsOrganization(organization.id, async () => {
      await repo.recordCreated(organization.id, signup ? 'Created by self-service sign-up' : 'Created from the operator console', actor?.id ?? null, trial ? 'trialing' : 'active');
      await specialtyService.assignInitial(organization.id, initialSpecialties);
      await permissionService.provisionDefaultRoles(organization.id);
      await clinicalCatalogService.seedOrganization(organization.id);
      await communicationService.seedOrganization(organization.id);
      // 040 (MVP v1.36 §3 S8): the bilingual starter suggestions (insert-only).
      await textSuggestionService.seedOrganization(organization.id);
      await channelRepository.ensureSettings(organization.id, actor?.id ?? null);
      const branch = await branchService.createBranch({ ...input.branch, country: input.branch.country.toUpperCase() }, organization.id);
      await serviceService.seedBranchServices(branch.id, organization.id);
      // 038 (§27.1 DM3): a non-dental specialty's starter catalogue and services, once the branch exists.
      await specialtyService.seedHeldSpecialties(organization.id);
      const ownerRole = await roleRepository.findBySlug(organization.id, 'owner');
      if (!ownerRole) throw new Error('The owner role was not provisioned');
      const owner = await userRepository.create(
        {
          organization_id: organization.id,
          branch_id: branch.id,
          email,
          // 064 (owner 2026-12-30): the first Owner is a person like any other — a name to sign in with, derived from the address
          // when the operator names none (the console asks for an address, never for a sign-in name).
          username: await identityService.freeSignInName(email),
          first_name: input.owner.first_name.trim(),
          last_name: input.owner.last_name.trim(),
          ...(input.owner.phone ? { phone: input.owner.phone } : {}),
          // 049 (MVP v1.47 §5 SR8): "Do you also treat patients?" — a solo doctor-owner books and starts visits at once.
          ...(input.owner.is_provider === true ? { is_provider: true } : {}),
          // Console: unusable until the Owner follows the set-password link (a random value nobody holds) — or, v1.39, the
          // first-time password the operator hands over. Sign-up (031): the password the Owner chose, hashed at sign-up.
          password_hash: options.ownerPasswordHash ?? (await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10)),
        },
        [ownerRole.id]
      );
      await invalidateReads();
      // D14: the Owner always sets their own password - through the e-mailed link (a sign-up already has the one the Owner chose).
      if (!options.ownerPasswordHash) await sendOwnerLink(owner, organization.locale);
      // 028 US12 (FR-057): a clinic made from a lead is linked to it; a trial clinic without one gets a lead of its own.
      const leadId = input.lead_id ?? (trial ? await leadService.ensureForTrial({
        organization_name: organization.name,
        owner_name: `${input.owner.first_name} ${input.owner.last_name}`.trim(),
        owner_email: email,
        owner_phone: input.owner.phone ?? null,
        country: organization.country ?? input.organization.country,
        language: organization.locale,
      }, actor?.id ?? null, signup ? 'Self-service sign-up' : undefined) : null);
      if (leadId) await leadService.link(leadId, organization.id, trial, actor?.id ?? null);
      const first_sign_in = options.ownerPasswordHash ? 'own_password' : 'set_password_link';
      return { tenant: await detail(organization.id), owner: { id: owner.id, email: owner.email, first_sign_in } };
    });
  } catch (err) {
    await repo.purgeOrganization(organization.id).catch(() => undefined);
    await invalidateReads();
    throw err;
  }
};

const sendOwnerLink = async (owner: { id: string; email: string | null; first_name: string; last_name: string }, locale: string) => {
  const t = i18next.getFixedT(locale === 'en' ? 'en' : 'ar') as unknown as (key: string, options?: Record<string, unknown>) => string;
  await authService.sendSetPasswordLink(owner, t);
};

/** 031: whether an organisation slug cannot be given (sign-up picks a free one) — 034: reserved, used now or before. */
export const slugTaken = async (slug: string): Promise<boolean> => isReservedSlug(slug) || hostsDirectory.slugInUse(slug);
