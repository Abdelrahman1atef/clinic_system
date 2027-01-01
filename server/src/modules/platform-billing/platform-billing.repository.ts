// 032 (MVP v1.27 §25 part 3): cross-clinic billing reads — the console's lists and the billing run's searches — through
// the audited bypass client (tests/architecture/bypass-usage.test.ts). Writes to one clinic's rows go through
// subscription.repository.ts inside that clinic's context.
import type { Prisma, SubscriptionStatus } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SubscriptionFilters {
  status?: SubscriptionStatus;
  plan_id?: string;
  cycle?: 'monthly' | 'yearly';
  method?: 'card' | 'bank_transfer';
  renewal_before?: Date;
  dunning?: boolean;
  q?: string;
  organization_id?: string;
  skip: number;
  take: number;
}

const subscriptionWhere = (f: SubscriptionFilters): Prisma.SubscriptionWhereInput => ({
  ...(f.organization_id ? { organization_id: f.organization_id } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.plan_id ? { plan_id: f.plan_id } : {}),
  ...(f.cycle ? { cycle: f.cycle } : {}),
  ...(f.method ? { method: f.method } : {}),
  ...(f.renewal_before ? { current_period_end: { lte: f.renewal_before } } : {}),
  ...(f.dunning ? { status: 'past_due' } : {}),
  ...(f.q ? { organization: { name: { contains: f.q, mode: 'insensitive' } } } : {}),
});

const LIST_SELECT = {
  id: true, status: true, cycle: true, method: true, current_period_start: true, current_period_end: true, cancel_at_period_end: true,
  past_due_since: true, retry_count: true, next_retry_at: true, hard_declined: true, created_at: true,
  organization: { select: { id: true, name: true, name_ar: true, status: true } },
  plan: { select: { id: true, code: true, name: true, name_ar: true, price_monthly: true, price_yearly: true } },
} as const;

export const listSubscriptions = async (f: SubscriptionFilters) => {
  const where = subscriptionWhere(f);
  const [items, total] = await Promise.all([
    bypassPrisma.subscription.findMany({ where, select: LIST_SELECT, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: f.skip, take: f.take }),
    bypassPrisma.subscription.count({ where }),
  ]);
  return { items, total };
};

export const findSubscriptionDetail = (id: string) =>
  bypassPrisma.subscription.findUnique({
    where: { id },
    select: {
      ...LIST_SELECT,
      scheduled_plan: { select: { id: true, code: true, name: true, name_ar: true } },
      scheduled_cycle: true, canceled_at: true, first_paid_at: true, organization_id: true,
      payment_method: { select: { brand: true, last4: true, exp_month: true, exp_year: true } },
      events: { orderBy: { created_at: 'desc' }, take: 100 },
      invoices: { orderBy: { created_at: 'desc' }, take: 50, select: { id: true, number: true, kind: true, status: true, total: true, issue_date: true, due_date: true, einvoice_status: true } },
    },
  });

export const paymentsOfSubscription = (subscription_id: string) =>
  bypassPrisma.platformPayment.findMany({
    where: { invoice: { subscription_id } },
    orderBy: { created_at: 'desc' },
    take: 100,
    select: {
      id: true, invoice_id: true, amount: true, method: true, status: true, provider: true, attempt: true, decline_code: true, decline_kind: true,
      transfer_reference: true, refunded_amount: true, received_at: true, created_at: true,
    },
  });

export const findSubscriptionOrg = (id: string) => bypassPrisma.subscription.findUnique({ where: { id }, select: { id: true, organization_id: true } });

export interface InvoiceFilters {
  status?: 'draft' | 'issued' | 'paid' | 'void';
  einvoice_status?: 'pending' | 'cleared' | 'reported' | 'rejected';
  organization_id?: string;
  from?: Date;
  to?: Date;
  skip: number;
  take: number;
}

export const listInvoices = async (f: InvoiceFilters) => {
  const where: Prisma.PlatformInvoiceWhereInput = {
    ...(f.status ? { status: f.status } : { status: { not: 'draft' } }),
    ...(f.einvoice_status ? { einvoice_status: f.einvoice_status } : {}),
    ...(f.organization_id ? { organization_id: f.organization_id } : {}),
    ...(f.from || f.to ? { issue_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
  };
  const [items, total] = await Promise.all([
    bypassPrisma.platformInvoice.findMany({
      where,
      orderBy: [{ issue_date: 'desc' }, { created_at: 'desc' }],
      skip: f.skip,
      take: f.take,
      select: {
        id: true, number: true, kind: true, status: true, issue_date: true, due_date: true, total: true, amount_paid: true,
        einvoice_type: true, einvoice_status: true, einvoice_message: true, subscription_id: true,
        organization: { select: { id: true, name: true, name_ar: true } },
      },
    }),
    bypassPrisma.platformInvoice.count({ where }),
  ]);
  return { items, total };
};

export const findInvoiceDetail = (id: string) =>
  bypassPrisma.platformInvoice.findUnique({
    where: { id },
    include: {
      lines: { orderBy: { sort_order: 'asc' } },
      payments: { orderBy: { created_at: 'asc' } },
      credit_notes: { orderBy: { created_at: 'asc' } },
      organization: { select: { id: true, name: true, name_ar: true } },
    },
  });

export const findInvoiceOrg = (id: string) => bypassPrisma.platformInvoice.findUnique({ where: { id }, select: { id: true, organization_id: true } });

/** T141-01: one invoice line, with what it charged - the row a refund names and a grant's `origin_ref` points at. */
export const findLine = (id: string) =>
  bypassPrisma.platformInvoiceLine.findUnique({
    where: { id },
    select: { id: true, invoice_id: true, organization_id: true, description: true, amount: true, charged_amount_minor: true },
  });

export const findPaymentOrg = (id: string) => bypassPrisma.platformPayment.findUnique({ where: { id }, select: { id: true, organization_id: true, invoice_id: true } });

/** The payment a gateway callback names, to act as its clinic. */
export const findPaymentByProviderId = (provider_payment_id: string) =>
  bypassPrisma.platformPayment.findUnique({ where: { provider_payment_id }, select: { id: true, organization_id: true } });

export const findPaymentByCheckout = (checkout_session: string) =>
  bypassPrisma.platformPayment.findFirst({ where: { checkout_session }, select: { id: true, organization_id: true } });

// ---- the billing run (research R9) ----------------------------------------------------------------------------------------

const ids = { id: true, organization_id: true } as const;
// A clinic an operator suspended or that is cancelled is never charged (rule P10); one suspended for an unpaid
// subscription has no active subscription to renew.
const billable: Prisma.SubscriptionWhereInput = { organization: { status: { in: ['active', 'past_due', 'trialing'] } } };

/**
 * 044 (audit FIN-01): payments the gateway confirmed (`succeeded`, received between `from` and `to`) that did not pay
 * their invoice — a stop between the charge and the invoice, a callback the gateway gave up on, or a refund that failed.
 * Bounded by time: the run looks back a month, and leaves the last minutes to the request or callback still applying them.
 */
export const unappliedPayments = (from: Date, to: Date) =>
  bypassPrisma.$queryRaw<{ id: string; organization_id: string }[]>`
    SELECT p."id", p."organization_id" FROM "platform_payments" p
    JOIN "platform_invoices" i ON i."id" = p."invoice_id"
    JOIN "organizations" o ON o."id" = p."organization_id"
    WHERE p."status" = 'succeeded' AND COALESCE(p."received_at", p."created_at") >= ${from} AND COALESCE(p."received_at", p."created_at") < ${to}
      AND (i."paid_by_payment_id" IS NULL OR i."paid_by_payment_id" <> p."id") AND o."status" <> 'deleted'
    ORDER BY COALESCE(p."received_at", p."created_at") ASC LIMIT 500`;

/**
 * 044 (review): invoices paid between `from` and `to` whose effect a stop cut off — a subscription invoice of a subscription still
 * incomplete / past due / unpaid with nothing newer, or an upgrade invoice whose plan never changed (no plan change since it was
 * made) while its period runs.
 */
export const paidNotFollowedThrough = (from: Date, to: Date) =>
  bypassPrisma.$queryRaw<{ id: string; organization_id: string }[]>`
    SELECT i."id", i."organization_id" FROM "platform_invoices" i
    JOIN "subscriptions" s ON s."id" = i."subscription_id"
    WHERE i."status" = 'paid' AND i."paid_by_payment_id" IS NOT NULL AND i."paid_at" >= ${from} AND i."paid_at" < ${to}
      AND (
        (i."kind" = 'subscription' AND s."status" IN ('incomplete', 'past_due', 'unpaid')
          AND NOT EXISTS (SELECT 1 FROM "platform_invoices" n WHERE n."subscription_id" = s."id" AND n."created_at" > i."created_at"))
        OR (i."kind" = 'proration' AND s."status" <> 'canceled' AND (i."period_end" IS NULL OR i."period_end" > ${to})
          AND NOT EXISTS (SELECT 1 FROM "subscription_events" e WHERE e."subscription_id" = s."id"
            AND e."kind" IN ('upgraded', 'operator_change', 'change_applied') AND e."created_at" >= i."created_at"))
      )
    ORDER BY i."paid_at" ASC LIMIT 500`;

/** 044 (audit FIN-02): subscriptions with an upgrade charge left pending (no answer) since before `before`. */
export const staleUpgradeAttempts = async (before: Date) => {
  const rows = await bypassPrisma.platformPayment.findMany({
    where: {
      status: 'pending', method: 'card', save_card: false, checkout_session: null, created_at: { lt: before },
      invoice: { kind: 'proration', status: { in: ['draft', 'issued'] }, subscription: { ...billable, status: { not: 'canceled' } } },
    },
    select: { organization_id: true, invoice: { select: { subscription_id: true } } },
    orderBy: { created_at: 'asc' },
  });
  const seen = new Map<string, string>();
  for (const row of rows) if (row.invoice.subscription_id) seen.set(row.invoice.subscription_id, row.organization_id);
  return [...seen].map(([id, organization_id]) => ({ id, organization_id }));
};

export const dueRenewals = (now: Date) =>
  bypassPrisma.subscription.findMany({ where: { ...billable, status: 'active', current_period_end: { lte: now } }, select: ids, orderBy: { current_period_end: 'asc' } });

export const dueRetries = (now: Date) =>
  bypassPrisma.subscription.findMany({ where: { ...billable, status: 'past_due', method: 'card', hard_declined: false, next_retry_at: { lte: now } }, select: ids, orderBy: { next_retry_at: 'asc' } });

export const graceEnded = (now: Date, graceDays: number) =>
  bypassPrisma.subscription.findMany({ where: { status: 'past_due', past_due_since: { lte: new Date(now.getTime() - graceDays * DAY_MS) } }, select: ids });

/** Past-due subscriptions one day before their grace ends (the warning notice). */
export const graceEndingTomorrow = (now: Date, graceDays: number) =>
  bypassPrisma.subscription.findMany({
    where: {
      status: 'past_due',
      past_due_since: { lte: new Date(now.getTime() - (graceDays - 1) * DAY_MS), gt: new Date(now.getTime() - graceDays * DAY_MS) },
    },
    select: ids,
  });

/** Bank-transfer invoices past their due date while the subscription is still active. */
export const overdueBankInvoices = (now: Date) =>
  bypassPrisma.platformInvoice.findMany({
    where: { status: 'issued', due_date: { lt: now }, subscription: { method: 'bank_transfer', status: 'active' } },
    select: { id: true, organization_id: true, subscription_id: true },
  });

/** Active cards expiring within `days` (the reminder search). */
export const expiringCards = (now: Date, days: number) => {
  const limit = new Date(now.getTime() + days * DAY_MS);
  return bypassPrisma.savedPaymentMethod.findMany({
    where: {
      status: 'active',
      OR: [{ exp_year: { lt: limit.getUTCFullYear() } }, { exp_year: limit.getUTCFullYear(), exp_month: { lte: limit.getUTCMonth() + 1 } }],
      organization: { subscriptions: { some: { status: { in: ['active', 'past_due'] }, method: 'card' } } },
    },
    select: { id: true, organization_id: true, exp_month: true, exp_year: true, brand: true, last4: true, expiry_notices: true },
  });
};

export const pendingEInvoices = () =>
  bypassPrisma.platformInvoice.findMany({ where: { einvoice_status: 'pending', status: { in: ['issued', 'paid'] } }, select: { id: true, organization_id: true }, take: 200 });

export const pendingCreditNotes = () =>
  bypassPrisma.platformCreditNote.findMany({ where: { einvoice_status: 'pending' }, select: { id: true, organization_id: true, invoice_id: true }, take: 200 });

// ---- revenue (research R11) ----------------------------------------------------------------------------------------------

export const plansByIds = (ids: string[]) =>
  ids.length ? bypassPrisma.plan.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, name_ar: true } }) : Promise.resolve([]);

export const movementsUntil = (until: Date, plan_id?: string) =>
  bypassPrisma.revenueMovement.findMany({
    where: { occurred_at: { lt: until }, ...(plan_id ? { plan_id } : {}) },
    select: { subscription_id: true, organization_id: true, occurred_at: true, month: true, kind: true, plan_id: true, mrr_before: true, mrr_after: true, invoice_id: true },
    orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
  });

/** Paid subscription revenue (VAT-exclusive subtotals) and credit notes by month of payment, for reconciliation. */
export const paidInvoicesBetween = (from: Date, to: Date) =>
  bypassPrisma.platformInvoice.findMany({
    where: { status: 'paid', paid_at: { gte: from, lt: to } },
    select: { id: true, number: true, subtotal: true, paid_at: true, organization_id: true, subscription_id: true, lines: { select: { plan_id: true }, take: 1 } },
  });

export const creditNotesBetween = (from: Date, to: Date) =>
  bypassPrisma.platformCreditNote.findMany({ where: { created_at: { gte: from, lt: to } }, select: { id: true, subtotal: true, created_at: true, invoice_id: true } });

/**
 * Clinics whose trial ended in the range — their status left *trialing* (converted by a payment, or ended by the trial
 * job; the trial end date itself is cleared on conversion) — and whether they have a paid subscription.
 */
export const trialsEndedBetween = (from: Date, to: Date) =>
  bypassPrisma.organizationStatusChange.findMany({
    where: { from_status: 'trialing', to_status: { not: 'trialing' }, created_at: { gte: from, lt: to } },
    select: { organization_id: true, created_at: true, organization: { select: { subscriptions: { where: { first_paid_at: { not: null } }, select: { id: true }, take: 1 } } } },
  });

/** Audit 2026-10-19 (A11a-5): every saved card's sealed gateway token (stored as JSON text), for the master-key rotation. */
export const findAllSealedCards = () => bypassPrisma.savedPaymentMethod.findMany({ select: { id: true, token_sealed: true } });

export const saveSealedCard = (id: string, token_sealed: string) => bypassPrisma.savedPaymentMethod.update({ where: { id }, data: { token_sealed }, select: { id: true } });
