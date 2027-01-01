import type { OrganizationStatus, SubscriptionKind, SubscriptionStatus } from '@prisma/client';
import { logger } from '../../config/logger';
import { env } from '../../config/env';
import { addPeriod, fromHalalas, monthlyEquivalent, type Cycle } from '../../shared/subscription-math';
import { logEvent } from '../../shared/log/events';
import * as tenantService from '../platform-tenant/platform-tenant.service';
import * as leadService from '../lead/lead.service';
import * as repo from './subscription.repository';

/**
 * 032 (MVP v1.27 §25 rules B2, B7–B10, B13–B14, B20; research R2, R11): the subscription's transitions and the clinic
 * status each one drives — active ↔ active, past_due ↔ past_due (cause `payment_failed`), unpaid ↔ suspended (cause
 * `payment_failed`), canceled ↔ cancelled. A clinic an operator suspended is never moved by a payment (rule P10). Every
 * change writes a subscription event and, when the monthly-recurring amount moves, a revenue movement. Callers run in
 * the clinic's context (`runAsOrganization`).
 */
export type Actor = { kind: 'system' } | { kind: 'owner'; id: string } | { kind: 'operator'; id: string };

const DAY_MS = 24 * 60 * 60 * 1000;

const actorFields = (actor: Actor) => ({ actor: actor.kind, actor_id: actor.kind === 'system' ? null : actor.id });

/**
 * T068-01: the recurring amount a subscription contributes to MRR - and nothing when it has no plan. A service subscription (backup quota, hosting) is
 * not priced through a plan here, and a software subscription's money is a recurring grant's, not a plan's. Reading the plan without this guard is a
 * crash rather than a zero: the first service subscription to lapse took the transition down with Cannot read properties of null.
 */
export const mrrOfSubscription = (sub: { plan: { price_monthly: unknown; price_yearly: unknown } | null; cycle: Cycle }): number =>
  sub.plan ? mrrOf(sub.plan, sub.cycle) : 0;

export const mrrOf = (plan: { price_monthly: unknown; price_yearly: unknown }, cycle: Cycle): number =>
  monthlyEquivalent(plan as { price_monthly: string; price_yearly: string }, cycle);

const firstOfMonth = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));

export const recordMovement = async (
  sub: { id: string; organization_id: string },
  kind: 'new' | 'expansion' | 'contraction' | 'churn' | 'reactivation',
  /**
   * T068-01: null for a subscription with no plan - a software or service subscription. A movement is a plan's amount moving, and the column is
   * `NOT NULL` on `revenue_movements`, so there is nothing to write. Guarded here rather than at each call site: the money-in path (`applyPaid`'s
   * `new`, its `reactivation`, `applyStarted`'s `new`) reached this with a null plan and would have moved the subscription to active and then thrown,
   * leaving the row moved and the money record missing - a half-applied payment, which is worse than a crash.
   */
  plan_id: string | null,
  before: number,
  after: number,
  at: Date,
  invoice_id: string | null = null
) => {
  if (!plan_id) return;
  if (before === after && kind !== 'new') return;
  await repo.addMovement({
    organization_id: sub.organization_id, subscription_id: sub.id, occurred_at: at, month: firstOfMonth(at), kind, plan_id,
    mrr_before: fromHalalas(before), mrr_after: fromHalalas(after), invoice_id,
  });
};

export const addEvent = (sub: { id: string; organization_id: string }, kind: string, from: SubscriptionStatus | null, to: SubscriptionStatus | null, actor: Actor, data: object = {}) =>
  repo.addEvent({ organization_id: sub.organization_id, subscription_id: sub.id, kind, from_status: from, to_status: to, data, ...actorFields(actor) });

/**
 * Moves the clinic's lifecycle status to follow the subscription (never out of an operator suspension). Audit 2026-10-19
 * (A12-01): a cancelled clinic only comes back as active — a new subscription paid after its own one ended — and never
 * out of a cancellation an operator made; billing never makes a cancelled clinic past due or suspended.
 */
/**
 * T068-01 (G11, G24): the clinic's status follows a **plan** subscription and nothing else. A service subscription (backup quota, hosting) or a recurring
 * software subscription lapsing must leave clinical access and the clinic's own status alone - a clinic whose hosting expired is still a clinic, and
 * suspending it would take the chart away over an invoice for a service the chart does not depend on. The guard lives here rather than at each call
 * site, because a rule written five times is a rule one of the five will lose.
 */
const syncClinicFor = async (sub: { kind: SubscriptionKind; organization_id: string }, to: OrganizationStatus, reason: string, at: Date): Promise<boolean> => {
  if (sub.kind !== 'plan') return false;
  return syncClinic(sub.organization_id, to, reason, at);
};

export const syncClinic = async (organization_id: string, to: OrganizationStatus, reason: string, at: Date): Promise<boolean> => {
  const org = await repo.findOrganization(organization_id);
  if (!org || org.status === to) return false;
  // 034 (§25 L10): a deleted clinic is terminal; billing never moves it.
  if (org.status === 'deleted') return false;
  if (org.status === 'suspended' && org.status_cause === 'operator') return false;
  if (org.status === 'cancelled' && (to !== 'active' || (await repo.lastStatusChangeByOperator(organization_id)))) return false;
  const cause = to === 'past_due' || to === 'suspended' ? 'payment_failed' : 'operator';
  const moved = await tenantService.moveStatus(organization_id, org.status, to, reason, null, { cause, at, ...(to === 'active' ? { trialEndsAt: null } : {}) });
  if (moved) logEvent('billing.clinic_status', { organization_id, from: org.status, to });
  return moved;
};

/** The clinic's plan follows its subscription (history row with no operator). */
export const assignPlan = async (organization_id: string, plan_id: string, reason: string) => {
  try {
    await tenantService.changePlan(organization_id, plan_id, reason, null);
  } catch (err) {
    logger.warn('Plan assignment from a subscription failed', { organization_id, error: (err as Error).message });
  }
};

/**
 * A confirmed payment of the subscription's open invoice (rules B3, B10): the first one starts the period and converts
 * the trial; a later one recovers a past-due subscription without moving its dates (its failed renewal already opened the new
 * period), and an UNPAID one - suspended, months may have passed - starts a fresh period on the payment date (audit FIN-11,
 * decision D17): the clinic pays the invoice it owed and nothing more, and the hourly run never catches up the months it was
 * suspended.
 */
export const applyPaid = async (sub: repo.SubscriptionRow, invoice: { id: string }, at: Date, actor: Actor) => {
  const from = sub.status;
  const mrr = mrrOfSubscription(sub);
  const first = sub.status === 'incomplete';
  const fresh = first || sub.status === 'unpaid';
  const data = fresh
    ? { status: 'active' as const, current_period_start: at, current_period_end: addPeriod(at, sub.cycle), ...(first ? { first_paid_at: sub.first_paid_at ?? at } : {}) }
    : { status: 'active' as const };
  if (!(await repo.updateIfStatus(sub.id, { in: ['incomplete', 'past_due', 'unpaid'] }, { ...data, past_due_since: null, retry_count: 0, next_retry_at: null, hard_declined: false }))) return false;
  await addEvent(sub, first ? 'activated' : 'recovered', from, 'active', actor, { invoice_id: invoice.id });
  if (first) {
    await recordMovement(sub, 'new', sub.plan_id, 0, mrr, at, invoice.id);
    // A software or service subscription carries no plan, and assigning one would answer the plan question with a row nobody bought.
    if (sub.kind === 'plan' && sub.plan_id) await assignPlan(sub.organization_id, sub.plan_id, 'Subscription paid');
    await leadService.markWon(sub.organization_id, null).catch(() => undefined);
  } else if (from === 'unpaid') {
    await recordMovement(sub, 'reactivation', sub.plan_id, 0, mrr, at, invoice.id);
  }
  await syncClinicFor(sub, 'active', first ? 'Subscription paid' : 'Subscription payment recovered', at);
  logEvent('billing.subscription_paid', { organization_id: sub.organization_id, subscription_id: sub.id, first });
  return true;
};

/**
 * A bank-transfer subscription set up by finance (rule B12): active from now with its first invoice issued and due —
 * the period starts at once and the clinic becomes active on the plan; an unpaid invoice past its date makes it past due.
 */
export const applyStarted = async (sub: repo.SubscriptionRow, invoice: { id: string }, at: Date, actor: Actor) => {
  if (!(await repo.updateIfStatus(sub.id, 'incomplete', { status: 'active', current_period_start: at, current_period_end: addPeriod(at, sub.cycle) }))) return false;
  await addEvent(sub, 'activated', 'incomplete', 'active', actor, { invoice_id: invoice.id, method: sub.method });
  await recordMovement(sub, 'new', sub.plan_id, 0, mrrOfSubscription(sub), at, invoice.id);
  // A software or service subscription carries no plan (T068-01), and assigning one would answer the plan question with a row nobody bought.
  if (sub.kind === 'plan' && sub.plan_id) await assignPlan(sub.organization_id, sub.plan_id, 'Bank-transfer subscription');
  await syncClinicFor(sub, 'active', 'Bank-transfer subscription started', at);
  return true;
};

/**
 * Starts the next period after a renewal (rule B7), applying a scheduled plan or cycle change (rule B13). Audit 2026-10-19
 * (AUD-17): once per period — only while the period still ends where it was read (false otherwise). A declined renewal
 * (`declined`) has already gone past due and keeps its dunning fields; a paid one clears them.
 */
export const applyRenewed = async (sub: repo.SubscriptionRow, invoice: { id: string }, at: Date, declined = false): Promise<boolean> => {
  const start = sub.current_period_end ?? at;
  const plan = sub.scheduled_plan ?? sub.plan;
  const cycle = (sub.scheduled_cycle ?? sub.cycle) as Cycle;
  const before = mrrOfSubscription(sub);
  // T068-01: a subscription with no plan renews its period and moves no amount - the same shape as `recordMovement`'s guard, applied here because the
  // period advance is still real for a service subscription.
  const after = plan ? mrrOf(plan, cycle) : before;
  const advanced = await repo.updateIf(sub.id, { status: { in: ['active', 'past_due'] }, current_period_end: sub.current_period_end }, {
    plan_id: plan?.id ?? null, cycle, scheduled_plan_id: null, scheduled_cycle: null, current_period_start: start, current_period_end: addPeriod(start, cycle),
    ...(declined ? {} : { past_due_since: null, retry_count: 0, next_retry_at: null }),
  });
  if (!advanced) return false;
  await addEvent(sub, sub.scheduled_plan_id || sub.scheduled_cycle ? 'change_applied' : 'renewed', sub.status, sub.status, { kind: 'system' }, { invoice_id: invoice.id });
  if (after !== before) await recordMovement(sub, after > before ? 'expansion' : 'contraction', plan?.id ?? null, before, after, at, invoice.id);
  if (plan && plan.id !== sub.plan_id) await assignPlan(sub.organization_id, plan.id, 'Scheduled subscription change');
  return true;
};

/**
 * A failed charge (rule B8): past due with the next retry scheduled — or, after a hard decline, no retries at all.
 * Audit 2026-10-19 (AUD-16): applied only while the subscription is still as read (status, retry count, card) — a payment
 * or a new card landing meanwhile wins and nothing is recorded (`applied: false`). `chargedWith` is the card the charge
 * used: when another card was saved while it ran, the decline is soft and the new card is tried at the next run.
 */
export const applyFailed = async (sub: repo.SubscriptionRow, at: Date, decline: { kind: 'soft' | 'hard'; code: string | null }, chargedWith?: string | null) => {
  const replaced = chargedWith !== undefined && sub.payment_method_id !== chargedWith;
  const kind = replaced ? 'soft' : decline.kind;
  const since = sub.past_due_since ?? at;
  const retries = sub.status === 'past_due' ? sub.retry_count + 1 : 0;
  const nextDay = env.BILLING_RETRY_DAYS[retries];
  const next = replaced ? at : kind === 'hard' || nextDay === undefined ? null : new Date(since.getTime() + nextDay * DAY_MS);
  const applied = await repo.updateIf(
    sub.id,
    { status: sub.status, retry_count: sub.retry_count, payment_method_id: sub.payment_method_id },
    { status: 'past_due', past_due_since: since, retry_count: retries, next_retry_at: next, hard_declined: kind === 'hard' }
  );
  if (!applied) return { applied: false, next_retry_at: null, kind };
  await addEvent(sub, sub.status === 'past_due' ? 'retry' : 'payment_failed', sub.status, 'past_due', { kind: 'system' }, { decline: kind, code: decline.code });
  await syncClinicFor(sub, 'past_due', 'Subscription payment failed', at);
  logEvent('billing.payment_failed', { organization_id: sub.organization_id, subscription_id: sub.id, decline: kind, retry: retries });
  return { applied: true, next_retry_at: next, kind };
};

/** The grace period ended unpaid (rule B9): unpaid, clinic suspended, the recurring amount churned. */
export const applyUnpaid = async (sub: repo.SubscriptionRow, at: Date) => {
  if (!(await repo.updateIfStatus(sub.id, 'past_due', { status: 'unpaid', next_retry_at: null }))) return false;
  await addEvent(sub, 'unpaid', 'past_due', 'unpaid', { kind: 'system' });
  if (sub.plan) await recordMovement(sub, 'churn', sub.plan_id, mrrOfSubscription(sub), 0, at);
  await syncClinicFor(sub, 'suspended', 'Subscription grace period ended unpaid', at);
  return true;
};

/** A cancellation reaching the period end, or an operator ending the subscription (rule B14). */
export const applyCanceled = async (
  sub: repo.SubscriptionRow,
  at: Date,
  actor: Actor,
  options: { data?: object; skipClinicSync?: boolean } = {}
) => {
  if (!(await repo.updateIfStatus(sub.id, { in: ['active', 'past_due', 'unpaid'] }, { status: 'canceled', canceled_at: at, next_retry_at: null }))) return false;
  await addEvent(sub, 'canceled', sub.status, 'canceled', actor, options.data ?? {});
  if (sub.status !== 'unpaid' && sub.plan) await recordMovement(sub, 'churn', sub.plan_id, mrrOfSubscription(sub), 0, at);
  // #1218: an operator's cancellation moves the clinic itself, with its own reason and admin id - a history row the sync cannot write. The caller owns that
  // transition and says so here; every other caller keeps the sync.
  if (!options.skipClinicSync) await syncClinicFor(sub, 'cancelled', 'Subscription ended', at);
  return true;
};

/**
 * An upgrade paid now (rule B13): the plan changes at once, the period stays (no invoice when nothing was left to
 * prorate). 044 (audit FIN-02): once — only while the subscription is still on the plan it was read on, so the request
 * and a late gateway callback for the same charge never both apply it (false for the one that lost).
 */
export const applyUpgrade = async (sub: repo.SubscriptionRow, plan: { id: string; price_monthly: unknown; price_yearly: unknown }, invoice: { id: string } | null, at: Date, actor: Actor): Promise<boolean> => {
  const before = mrrOfSubscription(sub);
  const after = mrrOf(plan, sub.cycle);
  if (!(await repo.updateIf(sub.id, { plan_id: sub.plan_id, status: { not: 'canceled' } }, { plan_id: plan.id, scheduled_plan_id: null, scheduled_cycle: null }))) return false;
  await addEvent(sub, 'upgraded', sub.status, sub.status, actor, { from_plan: sub.plan_id, to_plan: plan.id, invoice_id: invoice?.id ?? null });
  await recordMovement(sub, 'expansion', plan.id, before, after, at, invoice?.id ?? null);
  await assignPlan(sub.organization_id, plan.id, 'Subscription upgraded');
  return true;
};
