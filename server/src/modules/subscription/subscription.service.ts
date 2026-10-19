import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, conflict, notFound } from '../../shared/errors';
import { open as openSecret, seal as sealSecret, type SecretBox } from '../../shared/secret-box';
import { paymentGateway } from '../../shared/payments';
import type { RetrievedPayment } from '../../shared/payments/gateway';
import { runAsOrganization } from '../../shared/request-context';
import {
  addPeriod, changeKind, daysLeft, fromHalalas, periodPrice, prorationSubtotal, toHalalas, withVat, type Cycle,
} from '../../shared/subscription-math';
import * as auditService from '../audit/audit.service';
import * as limitService from '../limit/limit.service';
import * as repo from './subscription.repository';
import * as invoices from './subscription.invoices';
import * as state from './subscription.state';
import { notifyOwners } from './subscription.notices';

/**
 * 032 (MVP v1.27 §25 rules B1–B18; research R2–R6, R9): the Owner's subscription — checkout and payment on the gateway's
 * own page, confirmed only by the gateway; plan changes (upgrade now with proration, downgrade and cycle at renewal);
 * cancellation at the period end; the saved card; and the renewal / retry / grace steps the billing run calls.
 */
export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

type PlanRow = NonNullable<Awaited<ReturnType<typeof repo.findPlan>>>;

const money = (value: Prisma.Decimal | string | number) => fromHalalas(toHalalas(String(value)));
const amountOf = (plan: PlanRow, cycle: Cycle) => withVat(periodPrice(plan, cycle), env.BILLING_VAT_RATE);
const tokenAad = (organization_id: string) => `organization:${organization_id}:payment-token`;
const returnUrl = (paymentId: string) => `${env.CLIENT_URL.replace(/\/$/, '')}/admin/subscription?payment=${paymentId}`;
/** `card=<ms>`: when the set-up started — the page knows the card is saved once one newer than that shows. */
const cardReturnUrl = (since: Date) => `${env.CLIENT_URL.replace(/\/$/, '')}/admin/subscription?card=${since.getTime()}`;

const audit = (actor: Actor, meta: RequestMeta, entity_id: string, description: string, changes: Record<string, unknown> | null = null) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'subscription',
    entity_id,
    description,
    changes: changes ? Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, { before: null, after: v }])) : null,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const openToken = (organization_id: string, card: { token_sealed: string } | null | undefined): string | null => {
  if (!card) return null;
  try {
    return openSecret(JSON.parse(card.token_sealed) as SecretBox, tokenAad(organization_id));
  } catch (err) {
    logger.warn('Saved card token could not be opened', { organization_id, error: (err as Error).message });
    return null;
  }
};

const choosablePlan = async (plan_id: string, current_plan_id: string | null): Promise<PlanRow> => {
  const plan = await repo.findPlan(plan_id);
  if (!plan || plan.status !== 'active' || (!plan.is_public && plan.id !== current_plan_id)) {
    throw new AppError(400, 'errors.validation_error', [{ field: 'plan_id', key: 'errors.plan_not_available' }]);
  }
  return plan;
};

// ---- reading -------------------------------------------------------------------------------------------------------------

const planBrief = (plan: { id: string; code: string; name: string; name_ar: string }) => ({ id: plan.id, code: plan.code, name: plan.name, name_ar: plan.name_ar });

/** `GET /subscription` (contracts/clinic-api.md). */
export const overview = async (actor: Actor, now: Date = new Date()) => {
  const org = await repo.findOrganization(actor.organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  const [sub, card, plans, list] = await Promise.all([
    repo.findLive(actor.organization_id),
    repo.findActiveCard(actor.organization_id),
    repo.publicPlans(),
    repo.listInvoices(actor.organization_id),
  ]);
  const open = sub ? await repo.findOpenInvoice(sub.id) : null;
  const nextPlan = sub ? (sub.scheduled_plan ?? sub.plan) : null;
  const nextCycle = sub ? ((sub.scheduled_cycle ?? sub.cycle) as Cycle) : null;
  const trialDaysLeft = org.status === 'trialing' && org.trial_ends_at ? Math.max(0, Math.ceil((org.trial_ends_at.getTime() - now.getTime()) / 86_400_000)) : null;
  return {
    subscription: sub && {
      id: sub.id,
      status: sub.status,
      cycle: sub.cycle,
      method: sub.method,
      plan: planBrief(sub.plan),
      current_period_start: sub.current_period_start,
      current_period_end: sub.current_period_end,
      cancel_at_period_end: sub.cancel_at_period_end,
      scheduled_change: sub.scheduled_plan_id || sub.scheduled_cycle ? { plan: planBrief(nextPlan!), cycle: nextCycle, effective_at: sub.current_period_end } : null,
      next_amount: nextPlan && nextCycle ? amountOf(nextPlan, nextCycle) : null,
      past_due_since: sub.past_due_since,
      grace_ends_at: sub.past_due_since ? new Date(sub.past_due_since.getTime() + env.BILLING_GRACE_DAYS * 86_400_000) : null,
      next_retry_at: sub.next_retry_at,
      hard_declined: sub.hard_declined,
    },
    organization: { status: org.status, status_cause: org.status_cause, trial_ends_at: org.trial_ends_at, trial_days_left: trialDaysLeft },
    payment_method: card ? { brand: card.brand, last4: card.last4, exp_month: card.exp_month, exp_year: card.exp_year, saved_at: card.created_at } : null,
    plans: plans.map((plan) => ({ ...planBrief(plan), monthly: amountOf(plan, 'monthly'), yearly: amountOf(plan, 'yearly') })),
    open_invoice: open ? { id: open.id, number: open.number, total: money(open.total), due_date: open.due_date } : null,
    invoices: list.map((row) => ({
      id: row.id, number: row.number, kind: row.kind, issue_date: row.issue_date, due_date: row.due_date, total: money(row.total), status: row.status,
      einvoice_status: row.einvoice_status, downloadable: invoices.downloadable(row),
    })),
    gateway: paymentGateway().name,
  };
};

/** `GET /subscription/payments/:id` — what the return page polls (changes nothing). */
export const paymentStatus = async (actor: Actor, id: string) => {
  const payment = await repo.findPayment(id, actor.organization_id);
  if (!payment) throw notFound('errors.not_found');
  return { status: payment.status, decline_kind: payment.decline_kind };
};

/** `GET /subscription/invoices/:id` — the tax invoice for the PDF (rule B18). */
export const invoiceForPdf = async (actor: Actor, id: string) => {
  const invoice = await repo.findInvoice(id, actor.organization_id);
  if (!invoice || invoice.status === 'draft') throw notFound('errors.not_found');
  if (!invoices.downloadable(invoice)) throw conflict('errors.einvoice_not_cleared');
  return presentInvoice(invoice);
};

export const presentInvoice = (invoice: repo.InvoiceRow) => ({
  id: invoice.id,
  number: invoice.number,
  kind: invoice.kind,
  status: invoice.status,
  issue_date: invoice.issue_date,
  due_date: invoice.due_date,
  period_start: invoice.period_start,
  period_end: invoice.period_end,
  seller: invoice.seller,
  buyer: invoice.buyer,
  lines: invoice.lines.map((line) => ({
    description: line.description, description_ar: line.description_ar, quantity: String(line.quantity), unit_amount: money(line.unit_amount), amount: money(line.amount),
  })),
  subtotal: money(invoice.subtotal),
  vat_rate: String(Number(invoice.vat_rate)),
  vat_amount: money(invoice.vat_amount),
  total: money(invoice.total),
  amount_paid: money(invoice.amount_paid),
  currency: invoice.currency,
  paid_at: invoice.paid_at,
  einvoice: { type: invoice.einvoice_type, status: invoice.einvoice_status, uuid: invoice.einvoice_uuid, icv: invoice.einvoice_icv?.toString() ?? null, qr: invoice.einvoice_qr },
  credit_notes: invoice.credit_notes.map((note) => ({ id: note.id, number: note.number, total: money(note.total), reason: note.reason, created_at: note.created_at })),
});

// ---- checkout and payment (rules B3–B5, B10) ---------------------------------------------------------------------------------

/** Opens a gateway checkout for `invoice` and returns where to send the Owner. */
const openCheckout = async (organization_id: string, invoice: repo.InvoiceRow, description: string) => {
  const payment = await repo.createPayment({ organization_id, invoice_id: invoice.id, amount: invoice.total, method: 'card', status: 'pending', provider: paymentGateway().name, save_card: true });
  const session = await paymentGateway().createCheckout({
    paymentId: payment.id, organizationId: organization_id, amount: money(invoice.total), currency: 'SAR', description, saveCard: true, returnUrl: returnUrl(payment.id),
  });
  await repo.updatePayment(payment.id, { checkout_session: session.sessionId });
  return { checkout_url: session.url, payment_id: payment.id };
};

/** `POST /subscription/checkout` — subscribe (a trial, an ended trial, or after a cancellation) by card. */
export const checkout = async (actor: Actor, input: { plan_id: string; cycle: Cycle }, meta: RequestMeta, now: Date = new Date()) => {
  const org = await repo.findOrganization(actor.organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  if (org.status === 'suspended' && org.status_cause === 'operator') throw conflict('errors.subscription_suspended_operator');
  const existing = await repo.findLive(actor.organization_id);
  if (existing && existing.status !== 'incomplete') throw conflict('errors.subscription_exists');
  const plan = await choosablePlan(input.plan_id, org.plan_id);
  const sub = existing
    ? await repo.update(existing.id, { plan_id: plan.id, cycle: input.cycle })
    : await repo.create({ organization_id: actor.organization_id, plan_id: plan.id, cycle: input.cycle, method: 'card', status: 'incomplete', created_by_user_id: actor.id });
  if (!existing) await state.addEvent(sub, 'created', null, 'incomplete', { kind: 'owner', id: actor.id }, { plan_id: plan.id, cycle: input.cycle });
  // A previous unpaid checkout draft is replaced by this one (a late payment of it is refunded on arrival).
  for (const stale of await repo.findDrafts(sub.id)) await invoices.voidInvoice(stale.id, actor.organization_id, 'Replaced by a new checkout');
  const end = addPeriod(now, input.cycle);
  const draft = await invoices.createDraft({
    organization_id: actor.organization_id,
    subscription_id: sub.id,
    kind: 'subscription',
    period_start: now,
    period_end: end,
    lines: [{ ...invoices.planLine(plan, input.cycle, now, end), plan_id: plan.id, period_start: now, period_end: end, unit_halalas: periodPrice(plan, input.cycle), amount_halalas: periodPrice(plan, input.cycle) }],
  });
  const result = await openCheckout(actor.organization_id, draft, `${plan.name} — ${input.cycle}`);
  await audit(actor, meta, sub.id, 'checkout', { plan_id: plan.id, cycle: input.cycle });
  return result;
};

/** `POST /subscription/pay` — pays the open invoice of a past-due or unpaid subscription by card. */
export const pay = async (actor: Actor, meta: RequestMeta) => {
  const sub = await repo.findLive(actor.organization_id);
  if (!sub || !['past_due', 'unpaid'].includes(sub.status)) throw conflict('errors.nothing_to_pay');
  const open = await repo.findOpenInvoice(sub.id);
  if (!open) throw conflict('errors.nothing_to_pay');
  const result = await openCheckout(actor.organization_id, open, open.number ?? 'invoice');
  await audit(actor, meta, sub.id, 'pay_open_invoice', { invoice_id: open.id });
  return result;
};

/** `POST /subscription/card` — saves a new card on the gateway's page (zero-amount set-up). */
export const cardSetup = async (actor: Actor, meta: RequestMeta) => {
  const session = await paymentGateway().createCardSetup({ organizationId: actor.organization_id, returnUrl: cardReturnUrl(new Date()) });
  const sub = await repo.findLive(actor.organization_id);
  await audit(actor, meta, sub?.id ?? actor.organization_id, 'card_setup');
  return { checkout_url: session.url };
};

const saveCardFrom = async (organization_id: string, card: NonNullable<RetrievedPayment['card']>) => {
  const sealed = JSON.stringify(sealSecret(card.token, tokenAad(organization_id)));
  const saved = await repo.saveCard(organization_id, { provider: paymentGateway().name, token_sealed: sealed, brand: card.brand.slice(0, 20), last4: card.last4.slice(-4), exp_month: card.expMonth, exp_year: card.expYear });
  const sub = await repo.findLive(organization_id);
  if (sub) {
    await repo.update(sub.id, { payment_method_id: saved.id, hard_declined: false });
    await state.addEvent(sub, 'card_replaced', sub.status, sub.status, { kind: 'system' }, { brand: saved.brand, last4: saved.last4 });
  }
  return { saved, sub };
};

/** Marks an invoice paid by a confirmed payment and moves the subscription (rules B3, B10). */
const settleInvoice = async (organization_id: string, invoiceId: string, amount: string, at: Date) => {
  const invoice = await repo.findInvoice(invoiceId, organization_id);
  if (!invoice) return;
  const issued = invoice.status === 'draft' ? await invoices.issue(invoice.id, organization_id, at) : invoice;
  if (!(await repo.markInvoicePaid(issued.id, amount, at))) return;
  if (!issued.subscription_id) return;
  const sub = await repo.findById(issued.subscription_id, organization_id);
  if (sub && ['incomplete', 'past_due', 'unpaid'].includes(sub.status)) await state.applyPaid(sub, issued, at, { kind: 'system' });
  await notifyOwners(organization_id, 'payment_succeeded', { number: issued.number ?? '', total: money(issued.total) });
};

/**
 * A payment result the gateway confirmed (called by the callback handler, research R3/R5): settles the pending payment
 * once; a success pays the invoice (a second success for an already-paid invoice is refunded at once, rule B5); a card
 * set-up saves the card and retries a past-due subscription right away (rule B10).
 */
export const applyGatewayResult = async (
  providerPaymentId: string,
  result: RetrievedPayment,
  lookup: { id: string; organization_id: string } | null,
  now: Date = new Date()
): Promise<'applied' | 'ignored'> => {
  if (result.kind === 'card_setup') {
    if (result.status !== 'succeeded' || !result.card || !result.organizationId) return 'ignored';
    return runAsOrganization(result.organizationId, async () => {
      const { sub } = await saveCardFrom(result.organizationId, result.card!);
      if (sub && sub.status === 'past_due') await retryCharge(sub.id, result.organizationId, now);
      return 'applied' as const;
    });
  }
  if (!lookup) return 'ignored';
  return runAsOrganization(lookup.organization_id, async () => {
    const payment = await repo.findPayment(lookup.id, lookup.organization_id);
    if (!payment || payment.status !== 'pending') return 'ignored' as const;
    if (result.status === 'pending') return 'ignored' as const;
    const settled = await repo.settlePayment(payment.id, {
      status: result.status === 'succeeded' ? 'succeeded' : result.status === 'canceled' ? 'canceled' : 'failed',
      provider_payment_id: providerPaymentId,
      decline_code: result.declineCode ?? null,
      decline_kind: result.declineKind ?? null,
      received_at: result.status === 'succeeded' ? now : null,
    });
    if (!settled || result.status !== 'succeeded') return settled ? ('applied' as const) : ('ignored' as const);
    const invoice = await repo.findInvoice(payment.invoice_id, lookup.organization_id);
    if (!invoice || invoice.status === 'paid' || invoice.status === 'void') {
      // The same invoice paid twice (two tabs), or a checkout replaced by a newer one: give this payment back.
      await paymentGateway().refund({ providerPaymentId, amount: money(payment.amount) });
      await repo.updatePayment(payment.id, { status: 'refunded', refunded_amount: payment.amount });
      logger.info('Duplicate subscription payment refunded', { organization_id: lookup.organization_id, payment_id: payment.id });
      return 'applied' as const;
    }
    if (result.card && payment.save_card) await saveCardFrom(lookup.organization_id, result.card);
    await settleInvoice(lookup.organization_id, payment.invoice_id, money(payment.amount), now);
    return 'applied' as const;
  });
};

// ---- changes and cancellation (rules B13–B14) -------------------------------------------------------------------------------

const overLimits = async (organization_id: string, plan: PlanRow) => {
  const limits = (plan.limits ?? {}) as Record<string, number | null>;
  const used = await limitService.usage(organization_id);
  return (['users', 'providers', 'branches', 'storage_bytes'] as const)
    .filter((key) => typeof limits[key] === 'number' && used[key] > (limits[key] as number))
    .map((key) => ({ limit: key, allowed: limits[key] as number, used: used[key] }));
};

const requireActive = async (organization_id: string) => {
  const sub = await repo.findLive(organization_id);
  if (!sub) throw conflict('errors.subscription_none');
  if (sub.status !== 'active') throw conflict('errors.subscription_not_active');
  return sub;
};

/** `POST /subscription/preview-change`. */
export const previewChange = async (actor: Actor, input: { plan_id: string; cycle: Cycle }, now: Date = new Date()) => {
  const sub = await requireActive(actor.organization_id);
  const plan = await choosablePlan(input.plan_id, sub.plan_id);
  const kind = changeKind({ plan_id: sub.plan_id, cycle: sub.cycle, plan: sub.plan }, { plan_id: plan.id, cycle: input.cycle, plan });
  const upgrade = kind === 'upgrade' && sub.method === 'card';
  const subtotal = upgrade ? prorationSubtotal(periodPrice(sub.plan, sub.cycle), periodPrice(plan, sub.cycle), sub.current_period_start!, sub.current_period_end!, now) : 0;
  return {
    kind,
    effective: upgrade ? 'now' : kind === 'none' ? null : 'renewal',
    amount_due: upgrade ? withVat(subtotal, env.BILLING_VAT_RATE) : null,
    over_limits: kind === 'downgrade' || kind === 'cycle' ? await overLimits(actor.organization_id, plan) : [],
  };
};

/** `POST /subscription/change` — upgrade now (charged off-session) or schedule for the renewal. */
export const change = async (actor: Actor, input: { plan_id: string; cycle: Cycle }, meta: RequestMeta, now: Date = new Date()) => {
  const sub = await requireActive(actor.organization_id);
  const plan = await choosablePlan(input.plan_id, sub.plan_id);
  const kind = changeKind({ plan_id: sub.plan_id, cycle: sub.cycle, plan: sub.plan }, { plan_id: plan.id, cycle: input.cycle, plan });
  if (kind === 'none') return overview(actor, now);
  if (kind !== 'upgrade' || sub.method !== 'card') {
    await repo.update(sub.id, { scheduled_plan_id: plan.id === sub.plan_id ? null : plan.id, scheduled_cycle: input.cycle === sub.cycle ? null : input.cycle });
    await state.addEvent(sub, 'change_scheduled', sub.status, sub.status, { kind: 'owner', id: actor.id }, { plan_id: plan.id, cycle: input.cycle });
    await audit(actor, meta, sub.id, 'change_scheduled', { plan_id: plan.id, cycle: input.cycle });
    return overview(actor, now);
  }
  const token = openToken(actor.organization_id, sub.payment_method);
  if (!token) throw conflict('errors.no_saved_card');
  const { left, total } = daysLeft(sub.current_period_start!, sub.current_period_end!, now);
  const subtotal = prorationSubtotal(periodPrice(sub.plan, sub.cycle), periodPrice(plan, sub.cycle), sub.current_period_start!, sub.current_period_end!, now);
  if (subtotal === 0) {
    await state.applyUpgrade(sub, plan, null, now, { kind: 'owner', id: actor.id });
  } else {
    const draft = await invoices.createDraft({
      organization_id: actor.organization_id,
      subscription_id: sub.id,
      kind: 'proration',
      period_start: now,
      period_end: sub.current_period_end,
      lines: [{ ...invoices.prorationLine(plan, left, total), plan_id: plan.id, period_start: now, period_end: sub.current_period_end, quantity: (left / total).toFixed(4), unit_halalas: periodPrice(plan, sub.cycle) - periodPrice(sub.plan, sub.cycle), amount_halalas: subtotal }],
    });
    const payment = await repo.createPayment({ organization_id: actor.organization_id, invoice_id: draft.id, amount: draft.total, method: 'card', status: 'pending', provider: paymentGateway().name });
    const charge = await paymentGateway().chargeToken({ paymentId: payment.id, token, amount: money(draft.total), currency: 'SAR', description: `Upgrade to ${plan.name}` });
    await repo.settlePayment(payment.id, settledBy(charge, now));
    if (charge.status !== 'succeeded') {
      await invoices.voidInvoice(draft.id, actor.organization_id, 'Upgrade charge declined');
      throw new AppError(402, 'errors.payment_declined');
    }
    // A callback for this charge may have issued and paid the invoice first — both steps are idempotent.
    const issued = await invoices.issue(draft.id, actor.organization_id, now);
    await repo.markInvoicePaid(issued.id, issued.total, now);
    await state.applyUpgrade(sub, plan, issued, now, { kind: 'owner', id: actor.id });
  }
  await audit(actor, meta, sub.id, 'upgrade', { plan_id: plan.id });
  return overview(actor, now);
};

/** `DELETE /subscription/scheduled-change`. */
export const unschedule = async (actor: Actor, meta: RequestMeta) => {
  const sub = await requireActive(actor.organization_id);
  await repo.update(sub.id, { scheduled_plan_id: null, scheduled_cycle: null });
  await state.addEvent(sub, 'change_unscheduled', sub.status, sub.status, { kind: 'owner', id: actor.id });
  await audit(actor, meta, sub.id, 'change_unscheduled');
  return overview(actor);
};

/** `POST /subscription/cancel` / `resume` — at the period end (rule B14). */
export const setCancel = async (actor: Actor, cancel: boolean, meta: RequestMeta) => {
  const sub = await requireActive(actor.organization_id);
  if (sub.cancel_at_period_end !== cancel) {
    await repo.update(sub.id, { cancel_at_period_end: cancel });
    await state.addEvent(sub, cancel ? 'cancel_requested' : 'resumed', sub.status, sub.status, { kind: 'owner', id: actor.id });
    await audit(actor, meta, sub.id, cancel ? 'cancel_at_period_end' : 'resume');
  }
  return overview(actor);
};

// ---- the billing run's steps (research R9) ----------------------------------------------------------------------------------

const settledBy = (charge: { status: 'succeeded' | 'failed'; providerPaymentId: string | null; declineCode?: string; declineKind?: 'soft' | 'hard' }, now: Date) => ({
  status: charge.status,
  provider_payment_id: charge.providerPaymentId,
  decline_code: charge.declineCode ?? null,
  decline_kind: charge.declineKind ?? null,
  received_at: charge.status === 'succeeded' ? now : null,
});

/** Charges the open invoice with the saved card — a retry, a new card, or a renewal (rules B7–B8, B10). */
const chargeOpenInvoice = async (sub: repo.SubscriptionRow, invoice: repo.InvoiceRow, now: Date, retry: boolean) => {
  const token = openToken(sub.organization_id, sub.payment_method);
  const attempt = (invoice.payments?.length ?? 0) + 1;
  const payment = await repo.createPayment({ organization_id: sub.organization_id, invoice_id: invoice.id, amount: invoice.total, method: 'card', status: 'pending', provider: paymentGateway().name, attempt });
  const charge = token
    ? await paymentGateway().chargeToken({ paymentId: payment.id, token, amount: money(invoice.total), currency: 'SAR', description: invoice.number ?? 'renewal' })
    : { status: 'failed' as const, providerPaymentId: null, declineCode: 'no_card', declineKind: 'hard' as const };
  // Settled once: when the gateway's callback for this charge got there first, it already applied the result.
  if (!(await repo.settlePayment(payment.id, settledBy(charge, now)))) return charge.status === 'succeeded';
  if (charge.status === 'succeeded') {
    await repo.markInvoicePaid(invoice.id, invoice.total, now);
    const fresh = await repo.findById(sub.id, sub.organization_id);
    if (fresh && fresh.status !== 'active') await state.applyPaid(fresh, invoice, now, { kind: 'system' });
    await notifyOwners(sub.organization_id, 'payment_succeeded', { number: invoice.number ?? '', total: money(invoice.total) });
    return true;
  }
  const fresh = (await repo.findById(sub.id, sub.organization_id))!;
  const { next_retry_at } = await state.applyFailed(fresh, now, { kind: charge.declineKind ?? 'soft', code: charge.declineCode ?? null });
  const notice = charge.declineKind === 'hard' ? 'hard_declined' : !next_retry_at ? 'retries_exhausted' : retry ? 'retry_failed' : 'payment_failed';
  await notifyOwners(sub.organization_id, notice, {
    total: money(invoice.total),
    next_retry: next_retry_at ? next_retry_at.toISOString().slice(0, 10) : '',
    grace_end: new Date((fresh.past_due_since ?? now).getTime() + env.BILLING_GRACE_DAYS * 86_400_000).toISOString().slice(0, 10),
  });
  return false;
};

/** A subscription at its period end (rules B7, B12–B14): cancel, or issue the next period's invoice and charge it. */
export const renew = async (subscriptionId: string, organization_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, async () => {
    const sub = await repo.findById(subscriptionId, organization_id);
    if (!sub || sub.status !== 'active' || !sub.current_period_end || sub.current_period_end > now) return 'skipped';
    if (sub.cancel_at_period_end) {
      await state.applyCanceled(sub, now, { kind: 'system' });
      await notifyOwners(organization_id, 'subscription_ended', { date: now.toISOString().slice(0, 10) });
      return 'canceled';
    }
    const plan = sub.scheduled_plan ?? sub.plan;
    const cycle = (sub.scheduled_cycle ?? sub.cycle) as Cycle;
    const start = sub.current_period_end;
    const end = addPeriod(start, cycle);
    const draft = await invoices.createDraft({
      organization_id,
      subscription_id: sub.id,
      kind: 'subscription',
      period_start: start,
      period_end: end,
      due_date: sub.method === 'bank_transfer' ? new Date(now.getTime() + env.BANK_TRANSFER_DUE_DAYS * 86_400_000) : null,
      lines: [{ ...invoices.planLine(plan, cycle, start, end), plan_id: plan.id, period_start: start, period_end: end, unit_halalas: periodPrice(plan, cycle), amount_halalas: periodPrice(plan, cycle) }],
    });
    const issued = await invoices.issue(draft.id, organization_id, now);
    await state.applyRenewed(sub, issued, now);
    if (sub.method === 'bank_transfer') {
      await notifyOwners(organization_id, 'bank_invoice_issued', { number: issued.number ?? '', total: money(issued.total), due: issued.due_date?.toISOString().slice(0, 10) ?? '' });
      return 'invoiced';
    }
    const fresh = (await repo.findById(sub.id, organization_id))!;
    return (await chargeOpenInvoice(fresh, issued, now, false)) ? 'renewed' : 'failed';
  });

/** A past-due card subscription on a retry day, or right after a new card (rules B8, B10). */
export const retryCharge = async (subscriptionId: string, organization_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, async () => {
    const sub = await repo.findById(subscriptionId, organization_id);
    if (!sub || sub.status !== 'past_due' || sub.method !== 'card') return 'skipped';
    const open = await repo.findOpenInvoice(sub.id);
    if (!open) return 'skipped';
    return (await chargeOpenInvoice(sub, open, now, true)) ? 'recovered' : 'failed';
  });

/** The grace period ended unpaid (rule B9). */
export const endGrace = async (subscriptionId: string, organization_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, async () => {
    const sub = await repo.findById(subscriptionId, organization_id);
    if (!sub || sub.status !== 'past_due') return 'skipped';
    if (await state.applyUnpaid(sub, now)) {
      await notifyOwners(organization_id, 'suspended_unpaid', { date: now.toISOString().slice(0, 10) }, `${sub.id}:${sub.past_due_since?.toISOString() ?? ''}`);
      return 'suspended';
    }
    return 'skipped';
  });

/** One day before the grace ends (rule B9). */
export const warnGraceEnding = (subscriptionId: string, organization_id: string) =>
  runAsOrganization(organization_id, async () => {
    const sub = await repo.findById(subscriptionId, organization_id);
    if (!sub || sub.status !== 'past_due' || !sub.past_due_since) return false;
    const end = new Date(sub.past_due_since.getTime() + env.BILLING_GRACE_DAYS * 86_400_000);
    return notifyOwners(organization_id, 'grace_ending', { date: end.toISOString().slice(0, 10) }, `${sub.id}:${sub.past_due_since.toISOString()}`);
  });

/** A bank-transfer invoice past its due date (rule B12): past due, no retries. */
export const markOverdue = (subscriptionId: string, organization_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, async () => {
    const sub = await repo.findById(subscriptionId, organization_id);
    if (!sub || sub.status !== 'active' || sub.method !== 'bank_transfer') return 'skipped';
    const open = await repo.findOpenInvoice(sub.id);
    if (!open) return 'skipped';
    await state.applyFailed(sub, now, { kind: 'hard', code: 'bank_transfer_overdue' });
    await notifyOwners(organization_id, 'bank_invoice_overdue', { total: money(open.total), grace_end: new Date(now.getTime() + env.BILLING_GRACE_DAYS * 86_400_000).toISOString().slice(0, 10) });
    return 'past_due';
  });

/** Card-expiry reminders 30 and 7 days ahead (rule B11), each sent once per card. */
export const remindExpiringCard = (card: { id: string; organization_id: string; exp_month: number; exp_year: number; brand: string; last4: string }, days: 30 | 7) =>
  runAsOrganization(card.organization_id, () =>
    notifyOwners(card.organization_id, 'card_expiring', { brand: card.brand, last4: card.last4, month: String(card.exp_month).padStart(2, '0'), year: card.exp_year }, `${card.id}:${days}`)
  );

/** Resubmits a pending e-invoice — an invoice, or one of its credit notes (rule B16). */
export const retryEInvoice = (invoiceId: string, organization_id: string, creditNoteId: string | null = null) =>
  runAsOrganization(organization_id, async () => {
    const invoice = await repo.findInvoice(invoiceId, organization_id);
    if (!invoice) return;
    if (!creditNoteId) return void (await invoices.submitInvoice(invoice));
    const note = invoice.credit_notes.find((n) => n.id === creditNoteId);
    if (note) await invoices.submitCreditNote(note, invoice);
  });

/** The monthly-recurring amount of a subscription, for the console (halalas → string). */
export const mrrString = (plan: { price_monthly: unknown; price_yearly: unknown }, cycle: Cycle) => fromHalalas(state.mrrOf(plan, cycle));

export { amountOf as priceWithVat };
