import i18next from 'i18next';
import type { LimitKey, MessageTrigger } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { inSupportSession, runAsOrganization } from '../../shared/request-context';
import { sendMail } from '../../shared/mailer';
import { addDays, startOfDayInZone, zonedDateTime } from '../../shared/time';
import * as notificationService from '../notification/notification.service';
import * as permissionService from '../permission/permission.service';
import { LIMIT_KEYS, type LimitKeyName, type PlanLimits } from '../plan/plan.constants';
import * as repo from './limit.repository';

/**
 * 028 US4 (MVP v1.23 §25 P35–P38, FR-018–FR-023, research R3): the five metered limits of a clinic. `effective` is the plan's
 * limit unless a live operator override replaces it (`null` = unlimited); `usage` counts what the clinic uses now; `guard` runs
 * a creating write under a per-clinic lock so ten concurrent requests at limit − 1 admit exactly one; `messageDecision`
 * applies the monthly message rules (C3). Lowering a plan below current use deactivates nothing — it only refuses the
 * next creation. Threshold notices (80 %, 100 %, stopped) fire once a month through a claim row of their own
 * (`limit_notice_claims`, #387: a tenant row, so it works on a clinic's own machine with no Redis) and are re-armed by a plan
 * change or an override change.
 */

export type { LimitKeyName } from '../plan/plan.constants';

export interface UpgradeHint {
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
}

/** Where a clinic asks for another plan (`SUPPORT_*`). */
export const upgradeHint = (): UpgradeHint => ({ phone: env.SUPPORT_PHONE ?? null, whatsapp: env.SUPPORT_WHATSAPP ?? null, email: env.SUPPORT_EMAIL ?? null });

const contactText = (): string => Object.values(upgradeHint()).filter(Boolean).join(' · ') || '—';

const MB = 1024 * 1024;
/** Whole numbers for counts, megabytes / gigabytes for stored bytes — the text of a refusal or a notice. */
export const formatAmount = (kind: LimitKeyName, value: number): string => {
  if (kind !== 'storage_bytes') return String(value);
  return value >= 1024 * MB ? `${Math.round((value / (1024 * MB)) * 10) / 10} GB` : `${Math.round((value / MB) * 10) / 10} MB`;
};

// ---- effective limits and usage ---------------------------------------------------------------------------------------

export interface LimitOverride {
  limit_key: LimitKeyName;
  value: number | null;
  reason: string;
  ends_at: Date;
  set_by: string;
}

export interface Effective {
  values: PlanLimits;
  /** The plan's own figures, before any override. */
  plan: PlanLimits;
  overrides: LimitOverride[];
}

const planLimitsOf = (raw: unknown): PlanLimits =>
  Object.fromEntries(
    LIMIT_KEYS.map((key) => [key, raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>)[key] === 'number' ? (raw as Record<string, number>)[key] : null])
  ) as unknown as PlanLimits;

const presentOverride = (o: { limit_key: LimitKey; value: bigint | null; reason: string; ends_at: Date; set_by: string }): LimitOverride => ({
  limit_key: o.limit_key,
  value: o.value === null ? null : Number(o.value),
  reason: o.reason,
  ends_at: o.ends_at,
  set_by: o.set_by,
});

const mustOrganization = async (organization_id: string, db?: repo.Reader) => {
  const organization = await repo.findOrganization(organization_id, db);
  if (!organization) throw notFound('errors.organization_not_found');
  return organization;
};

/** The clinic's trial end (the plan page shows the days left). */
export const organizationBrief = async (organization_id: string): Promise<{ trial_ends_at: Date | null }> => {
  const { trial_ends_at } = await mustOrganization(organization_id);
  return { trial_ends_at };
};

/** The limit a clinic works under now: a live override wins over its plan; `null` is unlimited. */
export const effective = async (organization_id: string, now: Date = new Date(), db?: repo.Reader): Promise<Effective> => {
  const [organization, overrides] = await Promise.all([mustOrganization(organization_id, db), repo.findOverrides(organization_id, now, db)]);
  const plan = planLimitsOf(organization.plan.limits);
  const values = { ...plan };
  for (const override of overrides) values[override.limit_key] = override.value === null ? null : Number(override.value);
  return { values, plan, overrides: overrides.map(presentOverride) };
};

/** The calendar month in the organisation's time zone: messages restart counting on its first day. */
export const monthWindow = (timezone: string, now: Date): { start: Date; end: Date; label: string } => {
  const day = zonedDateTime(now, timezone).date;
  const first = `${day.slice(0, 7)}-01`;
  const nextFirst = `${addDays(first, 32).slice(0, 7)}-01`;
  return { start: startOfDayInZone(first, timezone), end: startOfDayInZone(nextFirst, timezone), label: day.slice(0, 7) };
};

const usageOf = async (organization_id: string, kind: LimitKeyName, timezone: string, now: Date, db?: repo.Reader): Promise<number> => {
  switch (kind) {
    case 'users':
      return repo.countActiveUsers(organization_id, db);
    case 'providers':
      return repo.countActiveProviders(organization_id, db);
    case 'branches':
      return repo.countActiveBranches(organization_id, db);
    case 'storage_bytes':
      return repo.sumStorageBytes(organization_id, db);
    case 'messages_per_month': {
      const { start, end } = monthWindow(timezone, now);
      return repo.countMessages(organization_id, start, end, db);
    }
  }
};

export type Usage = Record<LimitKeyName, number>;

export const usage = async (organization_id: string, now: Date = new Date()): Promise<Usage> => {
  const { timezone } = await mustOrganization(organization_id);
  const used = await Promise.all(LIMIT_KEYS.map((kind) => usageOf(organization_id, kind, timezone, now)));
  return Object.fromEntries(LIMIT_KEYS.map((kind, i) => [kind, used[i]])) as Usage;
};

// ---- threshold notices ----------------------------------------------------------------------------------------------------

type NoticeLevel = '80' | '100' | 'stopped';
const noticeTag = (kind: LimitKeyName, level: NoticeLevel) => (level === 'stopped' ? 'stopped' : `${kind}:${level}`);

/**
 * Claims this month's notice; true only for the caller whose insert won.
 *
 * #387: the claim is a tenant row (`limit_notice_claims`), taken through the module's repository like every other read and write
 * in it. It used to be `SET NX` in Redis, which a clinic's own machine does not have: the claim threw, the catch answered
 * "already claimed", and the notice was never sent. The unique key is the whole of the mutual exclusion, so two concurrent
 * callers cannot both send, and a conflict is the honest answer rather than a failure.
 */
const claimNotice = async (organization_id: string, month: string, tag: string): Promise<boolean> => {
  try {
    return await repo.claimNotice(organization_id, month, tag);
  } catch (err) {
    // Fail closed: a claim that cannot be taken sends nothing, which is a missed reminder rather than one per message.
    logger.warn('Limit notice claim failed', { error: (err as Error).message });
    return false;
  }
};

/** Re-arms the month's notices (a plan change or an override change gives the clinic a fresh start). */
export const rearmNotices = async (organization_id: string, now: Date = new Date()): Promise<void> => {
  try {
    const organization = await repo.findOrganization(organization_id);
    if (!organization) return;
    const { label } = monthWindow(organization.timezone, now);
    await repo.clearNoticeClaims(organization_id, label);
  } catch (err) {
    logger.warn('Limit notice re-arm failed', { error: (err as Error).message });
  }
};

const send = async (organization_id: string, locale: string, level: NoticeLevel, kind: LimitKeyName, used: number, allowed: number | null) => {
  const params = {
    limit: kind,
    used: formatAmount(kind, used),
    allowed: allowed === null ? '' : formatAmount(kind, allowed),
    contact: contactText(),
  };
  const holders = await runAsOrganization(organization_id, () => permissionService.holdersOf(organization_id, 'plan', 'read'));
  const keyOf = `notification.limit_${level}`;
  await runAsOrganization(organization_id, () =>
    notificationService.createForUsers(
      holders.map((h) => h.id),
      { organization_id, type: 'system', title_key: `${keyOf}.title`, body_key: `${keyOf}.body`, params, action_url: '/admin/plan', event_key: null }
    )
  );
  const t = i18next.getFixedT(locale === 'ar' ? 'ar' : 'en');
  const options = { ...params, interpolation: { escapeValue: false } };
  for (const owner of await repo.findOwners(organization_id)) {
    // 064: a member the clinic holds without an address cannot be told by mail.
    if (!owner.email) continue;
    await sendMail({ to: owner.email, subject: t(`mail.limit_${level}_subject`, options), text: t(`mail.limit_${level}_body`, options), kind: `limit_${level}` });
  }
};

/** Fires the 80 % / 100 % notice for each kind once a month; never throws (a notice must not fail the write that caused it). */
export const checkThresholds = async (organization_id: string, kinds: readonly LimitKeyName[], now: Date = new Date()): Promise<void> => {
  try {
    const organization = await mustOrganization(organization_id);
    const { values } = await effective(organization_id, now);
    const { label } = monthWindow(organization.timezone, now);
    for (const kind of kinds) {
      const allowed = values[kind];
      if (allowed === null || allowed <= 0) continue;
      const used = await usageOf(organization_id, kind, organization.timezone, now);
      const level: NoticeLevel | null = used >= allowed ? '100' : used >= allowed * 0.8 ? '80' : null;
      if (level && (await claimNotice(organization_id, label, noticeTag(kind, level)))) {
        await send(organization_id, organization.locale, level, kind, used, allowed);
      }
    }
  } catch (err) {
    logger.error('Limit notice failed', { organization_id, error: (err as Error).message });
  }
};

/** The monthly message allowance is used up and reminders stopped: tell the clinic once a month. */
const noticeStopped = async (organization_id: string, now: Date): Promise<void> => {
  try {
    const organization = await mustOrganization(organization_id);
    const { values } = await effective(organization_id, now);
    const { label } = monthWindow(organization.timezone, now);
    if (!(await claimNotice(organization_id, label, 'stopped'))) return;
    const used = await usageOf(organization_id, 'messages_per_month', organization.timezone, now);
    await send(organization_id, organization.locale, 'stopped', 'messages_per_month', used, values.messages_per_month);
  } catch (err) {
    logger.error('Limit notice failed', { organization_id, error: (err as Error).message });
  }
};

// ---- the guard ----------------------------------------------------------------------------------------------------------------

export const limitReached = (kind: LimitKeyName, allowed: number, used: number): AppError =>
  new AppError(
    403,
    'errors.plan_limit_reached',
    { code: 'plan_limit_reached', limit: kind, allowed, used, upgrade_hint: upgradeHint() },
    { limit: kind, allowed: formatAmount(kind, allowed), used: formatAmount(kind, used), contact: contactText() }
  );

export interface Requirement {
  kind: LimitKeyName;
  /** How many more of it the write adds (a user: 1; a file: its bytes). Zero or less needs no check. */
  add: number;
}

/** One guarded write at a time per organisation inside this process; the advisory lock covers other processes. */
const chains = new Map<string, Promise<unknown>>();
const serial = <T>(organization_id: string, work: () => Promise<T>): Promise<T> => {
  const previous = chains.get(organization_id) ?? Promise.resolve();
  const next = previous.then(work, work);
  const tail = next.catch(() => undefined);
  chains.set(organization_id, tail);
  void tail.then(() => {
    if (chains.get(organization_id) === tail) chains.delete(organization_id);
  });
  return next;
};

/**
 * Runs the creating write `fn` only when the clinic stays within its limits (MVP §25 P36): under the clinic's lock it recounts,
 * refuses with 403 `errors.plan_limit_reached` (`{ limit, allowed, used, upgrade_hint }`) when the write would pass a limit, and
 * otherwise runs `fn`, which commits before the next guarded write recounts — so concurrent creations at limit − 1 admit one.
 */
export const guard = async <T>(organization_id: string, requirements: readonly Requirement[], fn: () => Promise<T>, now: Date = new Date()): Promise<T> => {
  const needed = requirements.filter((r) => r.add > 0);
  // P52: a support-session request is never blocked by, and never counted towards, a limit.
  if (needed.length === 0 || inSupportSession()) return fn();
  const result = await serial(organization_id, () =>
    repo.withLocks(organization_id, needed.map((r) => r.kind), async (tx) => {
      // The reads run on the lock transaction's connection (one bypass connection per guard, however many clinics guard at once).
      const [organization, { values }] = await Promise.all([mustOrganization(organization_id, tx), effective(organization_id, now, tx)]);
      for (const { kind, add } of needed) {
        const allowed = values[kind];
        if (allowed === null) continue;
        const used = await usageOf(organization_id, kind, organization.timezone, now, tx);
        if (used + add > allowed) {
          void checkThresholds(organization_id, [kind], now);
          throw limitReached(kind, allowed, used);
        }
      }
      return fn();
    })
  );
  void checkThresholds(organization_id, needed.map((r) => r.kind), now);
  return result;
};

// ---- messages (C3) --------------------------------------------------------------------------------------------------------------

export type MessageDecision = 'allow' | 'count_only' | 'refuse';
export type MessageSource = 'manual' | 'campaign' | MessageTrigger;
/** Which identity sends: the clinic's own channel, or the platform's shared one. */
export type ChannelSource = 'own' | 'platform_default';

const ESSENTIAL_TRIGGERS: readonly MessageSource[] = ['appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h'];
export const isEssentialAutomation = (source: MessageSource): boolean => ESSENTIAL_TRIGGERS.includes(source);

/** Confirmations and reminders on the platform's channel may pass the allowance by this much before they stop. */
const PLATFORM_OVERAGE = 1.1;

/**
 * MVP §25 P37: confirmations and reminders through the clinic's own channel are always sent (and counted); through the
 * platform's shared channel they are sent up to 110 % of the allowance, then skipped; every other message — manual, campaign,
 * invoice and follow-up automations — stops at 100 %.
 */
export const messageDecision = async (
  organization_id: string,
  input: { source: MessageSource; channelSource: ChannelSource },
  now: Date = new Date(),
  db?: repo.Reader
): Promise<{ decision: MessageDecision; used: number; allowed: number | null }> => {
  if (inSupportSession()) return { decision: 'allow', used: 0, allowed: null };
  const [organization, { values }] = await Promise.all([mustOrganization(organization_id, db), effective(organization_id, now, db)]);
  const allowed = values.messages_per_month;
  if (allowed === null) return { decision: 'allow', used: 0, allowed };
  const used = await usageOf(organization_id, 'messages_per_month', organization.timezone, now, db);
  if (isEssentialAutomation(input.source)) {
    if (input.channelSource === 'own') return { decision: 'count_only', used, allowed };
    return { decision: used < Math.floor(allowed * PLATFORM_OVERAGE) ? 'allow' : 'refuse', used, allowed };
  }
  return { decision: used < allowed ? 'allow' : 'refuse', used, allowed };
};

/**
 * E1 (audit C6-14, MVP §25 P36): the monthly allowance check and the creation of the message under one lock. `messageDecision` counted and the
 * caller inserted afterwards, so concurrent sends at the cap all passed the count; here the clinic's lock is held from the decision until `fn`
 * (which inserts the row - and commits - before it returns) is done, so the next send recounts with this one included.
 */
export const withMessageAllowance = async <T>(
  organization_id: string,
  input: { source: MessageSource; channelSource: ChannelSource },
  now: Date,
  fn: (verdict: { decision: MessageDecision; used: number; allowed: number | null }) => Promise<T>
): Promise<T> => {
  if (inSupportSession()) return fn({ decision: 'allow', used: 0, allowed: null });
  return serial(organization_id, () => repo.withLocks(organization_id, ['messages_per_month'], async (tx) => fn(await messageDecision(organization_id, input, now, tx))));
};

/** Records that a counted message was created: the 80 % / 100 % notices follow it. */
export const noteMessage = (organization_id: string, now: Date = new Date()): Promise<void> => checkThresholds(organization_id, ['messages_per_month'], now);

/** A refused reminder or confirmation: the clinic hears once a month that reminders stopped. */
export const noteStopped = (organization_id: string, now: Date = new Date()): Promise<void> => noticeStopped(organization_id, now);

/** The refusal a manual send gets at the cap. */
export const messageLimitReached = (used: number, allowed: number): AppError => limitReached('messages_per_month', allowed, used);

// ---- the operator's view and overrides (US4 console) ----------------------------------------------------------------------------

export const detail = async (organization_id: string, now: Date = new Date()) => {
  const organization = await mustOrganization(organization_id);
  const [eff, used] = await Promise.all([effective(organization_id, now), usage(organization_id, now)]);
  return { effective: eff.values, plan: eff.plan, plan_ref: organization.plan, usage: used, overrides: eff.overrides };
};

export interface OverrideInput {
  value: number | null;
  reason: string;
  ends_at: Date;
}

export const setOverride = async (organization_id: string, key: LimitKeyName, input: OverrideInput, adminId: string) => {
  await mustOrganization(organization_id);
  const row = await repo.upsertOverride(organization_id, key, { value: input.value === null ? null : BigInt(input.value), reason: input.reason, ends_at: input.ends_at, set_by: adminId });
  await rearmNotices(organization_id);
  return presentOverride(row);
};

export const removeOverride = async (organization_id: string, key: LimitKeyName): Promise<void> => {
  await mustOrganization(organization_id);
  if (!(await repo.deleteOverride(organization_id, key))) throw notFound('errors.override_not_found');
  await rearmNotices(organization_id);
};

/** Limit and feature overrides ending within `days`, soonest first (the console's *ending soon* list and tile). */
export const ending = async (days: number, now: Date = new Date()) => {
  const to = new Date(now.getTime() + days * 86_400_000);
  const { limits, features } = await repo.findEnding(now, to);
  return [
    ...limits.map((o) => ({ kind: 'limit' as const, organization_id: o.organization_id, organization_name: o.organization.name, key: o.limit_key, value: o.value === null ? null : Number(o.value), enabled: null, reason: o.reason, ends_at: o.ends_at })),
    ...features.map((o) => ({ kind: 'feature' as const, organization_id: o.organization_id, organization_name: o.organization.name, key: o.key, value: null, enabled: o.enabled, reason: o.reason, ends_at: o.ends_at })),
  ]
    // `findEnding` selects the rows whose end falls inside the window, so a row with no end date cannot reach this list - but the column is nullable
    // now (T139: a switch with no end date holds until it is changed), and the type says so. A row without an end sorts last rather than throwing:
    // it is not "ending soon", it is not ending at all.
    .sort((a, b) => (a.ends_at?.getTime() ?? Number.POSITIVE_INFINITY) - (b.ends_at?.getTime() ?? Number.POSITIVE_INFINITY));
};

export const endingCount = (days: number, now: Date = new Date()): Promise<number> => repo.countEndingSoon(now, new Date(now.getTime() + days * 86_400_000));

/**
 * The overview tiles (T054): how many clinics are near a limit (80 % or more) and how many are at or over one. A clinic whose
 * limits are all unlimited is skipped without counting its use; counts only, no clinic data leaves.
 */
export const limitHealth = async (now: Date = new Date()): Promise<{ near: number; over: number }> => {
  let near = 0;
  let over = 0;
  for (const organization_id of await repo.findOrganizationIds()) {
    const { values } = await effective(organization_id, now);
    if (LIMIT_KEYS.every((key) => values[key] === null)) continue;
    const used = await usage(organization_id, now);
    const states = LIMIT_KEYS.map((key) => {
      const allowed = values[key];
      if (allowed === null) return 'ok';
      if (used[key] >= allowed) return 'over';
      return allowed > 0 && used[key] / allowed >= 0.8 ? 'near' : 'ok';
    });
    if (states.includes('over')) over += 1;
    else if (states.includes('near')) near += 1;
  }
  return { near, over };
};
