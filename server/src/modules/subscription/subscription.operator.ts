import { env } from '../../config/env';
import { AppError, conflict, notFound } from '../../shared/errors';
import { logEvent } from '../../shared/log/events';
import { errorFields } from '../../shared/log/error-fields';
import { paymentGateway } from '../../shared/payments';
import { runAsOrganization } from '../../shared/request-context';
import { addPeriod, fromHalalas, toHalalas, type Cycle } from '../../shared/subscription-math';
import * as repo from './subscription.repository';
import * as invoices from './subscription.invoices';
import * as state from './subscription.state';
import { notifyOwners } from './subscription.notices';
import { retryCharge, withBillingLock } from './subscription.service';

/**
 * 032 (MVP v1.27 §25 rules B10, B12, B17, B19; contracts/platform-api.md): what platform finance does to one clinic's
 * subscription, run in that clinic's context — a bank-transfer subscription, an operator plan change, a retry now, a
 * transfer marked paid, a void, a resend, an e-invoice retry and a refund (a credit note, through the gateway for a card
 * payment). The console module checks the role, the reason and the step-up, and records the platform audit entry.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const money = (value: unknown) => fromHalalas(toHalalas(String(value)));
const iso = (at: Date | null | undefined) => (at ? at.toISOString().slice(0, 10) : '');

const operatorPlan = async (plan_id: string) => {
  const plan = await repo.findPlan(plan_id);
  // An operator may place a clinic on a non-public plan (enterprise), never on a retired one.
  if (!plan || plan.status !== 'active') throw new AppError(400, 'errors.validation_error', [{ field: 'plan_id', key: 'errors.plan_not_available' }]);
  return plan;
};

const subscriptionOf = async (subscriptionId: string, organization_id: string) => {
  const sub = await repo.findById(subscriptionId, organization_id);
  if (!sub) throw notFound('errors.subscription_none');
  return sub;
};

/** `PUT /platform/tenants/:id/subscription` — bank transfer: a new subscription with its first invoice due, or a switch. */
export const setBankTransfer = (organization_id: string, input: { plan_id: string; cycle: Cycle }, admin_id: string, now: Date = new Date()) =>
  // Audit C5-18: under the clinic's billing lock like the other operator actions - a double submit cannot issue two first-period invoices.
  runAsOrganization(organization_id, () => withBillingLock(organization_id, async () => {
    if (!(await repo.findOrganization(organization_id))) throw notFound('errors.organization_not_found');
    const plan = await operatorPlan(input.plan_id);
    const actor = { kind: 'operator' as const, id: admin_id };
    const live = await repo.findLive(organization_id);
    if (live && live.status !== 'incomplete') {
      // A live subscription moves to bank transfer; a different plan or cycle waits for the renewal.
      await repo.update(live.id, {
        method: 'bank_transfer',
        next_retry_at: null,
        scheduled_plan_id: plan.id === live.plan_id ? null : plan.id,
        scheduled_cycle: input.cycle === live.cycle ? null : input.cycle,
      });
      await state.addEvent(live, 'method_changed', live.status, live.status, actor, { method: 'bank_transfer', plan_id: plan.id, cycle: input.cycle });
      return { subscription_id: live.id, invoice_id: null };
    }
    // The same request again (a double submit, now serialised): the invoice it already issued is the answer.
    if (live && live.status === 'incomplete' && live.method === 'bank_transfer' && live.plan_id === plan.id && live.cycle === input.cycle) {
      const open = await repo.findOpenInvoice(live.id);
      if (open) return { subscription_id: live.id, invoice_id: open.id };
    }
    const sub = live
      ? await repo.update(live.id, { plan_id: plan.id, cycle: input.cycle, method: 'bank_transfer' })
      : await repo.create({ organization_id, plan_id: plan.id, cycle: input.cycle, method: 'bank_transfer', status: 'incomplete', created_by_admin_id: admin_id });
    if (!live) await state.addEvent(sub, 'created', null, 'incomplete', actor, { plan_id: plan.id, cycle: input.cycle, method: 'bank_transfer' });
    for (const stale of await repo.findDrafts(sub.id)) await invoices.voidInvoice(stale.id, organization_id, 'Replaced by a bank-transfer subscription');
    const end = addPeriod(now, input.cycle);
    const draft = await invoices.createDraft({
      organization_id,
      subscription_id: sub.id,
      kind: 'subscription',
      period_start: now,
      period_end: end,
      due_date: new Date(now.getTime() + env.BANK_TRANSFER_DUE_DAYS * DAY_MS),
      lines: [await invoices.pricedPlanLine(plan, input.cycle, now, end)],
    });
    const issued = await invoices.issue(draft.id, organization_id, now);
    await state.applyStarted((await repo.findById(sub.id, organization_id))!, issued, now, actor);
    await notifyOwners(organization_id, 'bank_invoice_issued', { number: issued.number ?? '', total: money(issued.total), due: iso(issued.due_date) });
    return { subscription_id: sub.id, invoice_id: issued.id };
  }));

/** `POST /platform/subscriptions/:id/change-plan` — now (no charge: the next invoice carries it) or at the renewal. */
export const changePlan = (subscriptionId: string, organization_id: string, input: { plan_id: string; cycle: Cycle; effective: 'now' | 'renewal' }, admin_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, () => withBillingLock(organization_id, async () => {
    const sub = await subscriptionOf(subscriptionId, organization_id);
    if (sub.status === 'canceled') throw conflict('errors.subscription_not_active');
    // T068-01: a software or service subscription has no plan, so there is no plan to change - refused here rather than
    // dereferencing a plan the row does not have.
    if (!sub.plan) throw conflict('errors.subscription_not_a_plan');
    const plan = await operatorPlan(input.plan_id);
    const actor = { kind: 'operator' as const, id: admin_id };
    if (input.effective === 'renewal') {
      await repo.update(sub.id, { scheduled_plan_id: plan.id === sub.plan_id ? null : plan.id, scheduled_cycle: input.cycle === sub.cycle ? null : input.cycle });
      await state.addEvent(sub, 'change_scheduled', sub.status, sub.status, actor, { plan_id: plan.id, cycle: input.cycle });
      return { applied: 'renewal' as const };
    }
    const before = state.mrrOf(sub.plan, sub.cycle);
    const after = state.mrrOf(plan, input.cycle);
    await repo.update(sub.id, { plan_id: plan.id, cycle: input.cycle, scheduled_plan_id: null, scheduled_cycle: null });
    await state.addEvent(sub, 'operator_change', sub.status, sub.status, actor, { from_plan: sub.plan_id, to_plan: plan.id, cycle: input.cycle });
    if (sub.status === 'active' || sub.status === 'past_due') await state.recordMovement(sub, after > before ? 'expansion' : 'contraction', plan.id, before, after, now);
    await state.assignPlan(organization_id, plan.id, 'Operator subscription change');
    return { applied: 'now' as const };
  }));

/** `POST /platform/subscriptions/:id/retry` — charges the open invoice on the saved card now (even after a hard decline). */
export const retryNow = (subscriptionId: string, organization_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, async () => {
    const sub = await subscriptionOf(subscriptionId, organization_id);
    if (sub.status !== 'past_due' || sub.method !== 'card') throw conflict('errors.nothing_to_pay');
    if (!(await repo.findOpenInvoice(sub.id))) throw conflict('errors.nothing_to_pay');
    if (!sub.payment_method) throw conflict('errors.no_saved_card');
    const outcome = await retryCharge(sub.id, organization_id, now);
    // Audit 2026-10-19 (AUD-11): a charge for this clinic is already running (the billing run, a new card) — never a second one.
    if (outcome === 'busy') throw conflict('errors.billing_busy');
    return { outcome };
  });

/**
 * `POST /platform/platform-invoices/:id/mark-paid` — a bank transfer received (rule B10). Audit 2026-10-19 (AUD-16): the
 * payment and the paid invoice are written together or not at all (a lost race used to leave a phantom payment).
 */
export const markPaid = (invoiceId: string, organization_id: string, input: { reference: string; received_at?: Date }, admin_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, () => withBillingLock(organization_id, async () => {
    const invoice = await repo.findInvoice(invoiceId, organization_id);
    if (!invoice || invoice.status === 'draft') throw notFound('errors.not_found');
    if (invoice.status !== 'issued') throw conflict('errors.nothing_to_pay');
    const received = input.received_at ?? now;
    const payment = await repo.payInvoiceByTransfer(invoice, {
      organization_id, invoice_id: invoice.id, amount: invoice.total, method: 'bank_transfer', status: 'succeeded', transfer_reference: input.reference.slice(0, 100),
      received_at: received, created_by_admin_id: admin_id,
    }, received);
    if (!payment) throw conflict('errors.nothing_to_pay');
    if (invoice.subscription_id) {
      const sub = await repo.findById(invoice.subscription_id, organization_id);
      if (sub && ['incomplete', 'past_due', 'unpaid'].includes(sub.status)) await state.applyPaid(sub, invoice, received, { kind: 'operator', id: admin_id });
    }
    await notifyOwners(organization_id, 'payment_succeeded', { number: invoice.number ?? '', total: money(invoice.total) });
    return { payment_id: payment.id };
  }));

/** `POST /platform/platform-invoices/:id/void` — 409 once shared (rule B17: use a credit note). */
export const voidInvoice = (invoiceId: string, organization_id: string, reason: string) =>
  runAsOrganization(organization_id, async () => {
    const voided = await invoices.voidInvoice(invoiceId, organization_id, reason);
    return { id: voided.id, status: voided.status };
  });

/** `POST /platform/platform-invoices/:id/resend` — the Owners are told again (bell and e-mail). */
export const resend = (invoiceId: string, organization_id: string) =>
  runAsOrganization(organization_id, async () => {
    const invoice = await repo.findInvoice(invoiceId, organization_id);
    if (!invoice || invoice.status === 'draft' || invoice.status === 'void') throw notFound('errors.not_found');
    const sent =
      invoice.status === 'paid'
        ? await notifyOwners(organization_id, 'payment_succeeded', { number: invoice.number ?? '', total: money(invoice.total) })
        : await notifyOwners(organization_id, 'bank_invoice_issued', { number: invoice.number ?? '', total: money(invoice.total), due: iso(invoice.due_date) });
    return { sent };
  });

/** `POST /platform/platform-invoices/:id/einvoice-retry` — resubmits a pending or rejected e-invoice now. */
export const retryEInvoice = (invoiceId: string, organization_id: string) =>
  runAsOrganization(organization_id, async () => {
    const invoice = await repo.findInvoice(invoiceId, organization_id);
    if (!invoice || invoice.status === 'draft') throw notFound('errors.not_found');
    if (invoice.einvoice_status !== 'pending' && invoice.einvoice_status !== 'rejected') throw conflict('errors.conflict');
    const submitted = await invoices.submitInvoice(invoice);
    return { einvoice_status: submitted.einvoice_status, einvoice_message: submitted.einvoice_message };
  });

/**
 * `POST /platform/platform-payments/:id/refund` (step-up) — at most what is left of the payment; a card payment is
 * refunded through the gateway first, then a credit note records it against the invoice (rule B17).
 *
 * Audit 2026-10-19 (AUD-16): under the clinic's billing lock, with a gateway key made of the payment, what was refunded
 * before and the amount — a repeated submit replays the same refund instead of making a second one — and the payment's
 * refunded amount moves in the credit note's own transaction, only if nothing was refunded since it was read.
 */
export const refund = (paymentId: string, organization_id: string, input: { amount: string; reason: string }, admin_id: string, now: Date = new Date()) =>
  runAsOrganization(organization_id, () => withBillingLock(organization_id, async () => {
    const payment = await repo.findPayment(paymentId, organization_id);
    if (!payment) throw notFound('errors.not_found');
    if (payment.status !== 'succeeded' && payment.status !== 'partially_refunded') throw conflict('errors.refund_exceeds_payment');
    const amount = toHalalas(input.amount);
    const before = toHalalas(String(payment.refunded_amount));
    const left = toHalalas(String(payment.amount)) - before;
    if (amount <= 0 || amount > left) throw new AppError(400, 'errors.validation_error', [{ field: 'amount', key: 'errors.refund_exceeds_payment' }]);
    // The credit note must fit before any money moves (a refund without its credit note would leave the books wrong).
    const invoice = await repo.findInvoice(payment.invoice_id, organization_id);
    const credited = invoice?.credit_notes.reduce((sum, note) => sum + toHalalas(String(note.total)), 0) ?? 0;
    if (!invoice || credited + amount > toHalalas(String(invoice.total))) throw new AppError(400, 'errors.validation_error', [{ field: 'amount', key: 'errors.credit_exceeds_invoice' }]);
    const throughGateway = payment.method === 'card' && Boolean(payment.provider_payment_id);
    if (throughGateway) {
      const answer = await paymentGateway().refund({ providerPaymentId: payment.provider_payment_id!, amount: fromHalalas(amount), idempotencyKey: `refund:${payment.id}:${before}:${amount}` });
      if (answer.status !== 'succeeded') throw new AppError(502, 'errors.payments_unavailable');
    }
    const refunded = before + amount;
    try {
      const note = await invoices.creditNote(payment.invoice_id, organization_id, {
        total_halalas: amount, reason: input.reason, payment_id: payment.id, admin_id,
        refund: { payment_id: payment.id, from: fromHalalas(before), to: fromHalalas(refunded), status: refunded >= toHalalas(String(payment.amount)) ? 'refunded' : 'partially_refunded' },
      }, now);
      return { credit_note_id: note.id, number: note.number, refunded: fromHalalas(refunded) };
    } catch (err) {
      // The money moved but the books could not record it: say so loudly (repeating the same refund replays and records it).
      if (throughGateway) logEvent('billing.refund_unrecorded', { organization_id, payment_id: payment.id, amount: fromHalalas(amount), ...errorFields(err) }, 'error');
      throw err;
    }
  }));
