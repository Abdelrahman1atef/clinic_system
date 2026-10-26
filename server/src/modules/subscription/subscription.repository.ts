import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { INITIAL_PIH } from '../../shared/einvoicing/chain';

/**
 * 032 (MVP v1.27 §25 part 3): the clinic's own billing rows through the application client. Every function takes the
 * organisation and must run in its context (a request, or `runAsOrganization` in the billing run and callbacks), so the
 * row-level policies keep each clinic to itself. Cross-clinic scans live in `platform-billing.repository.ts`.
 */
const PLAN_SELECT = { id: true, code: true, name: true, name_ar: true, price_monthly: true, price_yearly: true, status: true, is_public: true, limits: true } as const;

export const SUBSCRIPTION_INCLUDE = {
  plan: { select: PLAN_SELECT },
  scheduled_plan: { select: PLAN_SELECT },
  payment_method: { select: { id: true, brand: true, last4: true, exp_month: true, exp_year: true, token_sealed: true, provider: true, created_at: true } },
} as const;

export type SubscriptionRow = Prisma.SubscriptionGetPayload<{ include: typeof SUBSCRIPTION_INCLUDE }>;

export const findLive = (organization_id: string) =>
  prisma.subscription.findFirst({ where: { organization_id, status: { not: 'canceled' } }, include: SUBSCRIPTION_INCLUDE });

export const findById = (id: string, organization_id: string) => prisma.subscription.findFirst({ where: { id, organization_id }, include: SUBSCRIPTION_INCLUDE });

export const create = (data: Prisma.SubscriptionUncheckedCreateInput) => prisma.subscription.create({ data, include: SUBSCRIPTION_INCLUDE });

export const update = (id: string, data: Prisma.SubscriptionUncheckedUpdateInput) => prisma.subscription.update({ where: { id }, data, include: SUBSCRIPTION_INCLUDE });

/** An update only when the row is still in one of `statuses` — false when another writer moved it first. */
export const updateIfStatus = async (id: string, statuses: Prisma.SubscriptionWhereInput['status'], data: Prisma.SubscriptionUncheckedUpdateInput): Promise<boolean> =>
  (await prisma.subscription.updateMany({ where: { id, status: statuses }, data })).count === 1;

/** Audit 2026-10-19 (AUD-16/17): an update only while the row still matches `expected` (compare-and-set) — false when another writer changed it first. */
export const updateIf = async (id: string, expected: Prisma.SubscriptionWhereInput, data: Prisma.SubscriptionUncheckedUpdateInput): Promise<boolean> =>
  (await prisma.subscription.updateMany({ where: { ...expected, id }, data })).count === 1;

export const addEvent = (data: Prisma.SubscriptionEventUncheckedCreateInput) => prisma.subscriptionEvent.create({ data });

export const addMovement = (data: Prisma.RevenueMovementUncheckedCreateInput) => prisma.revenueMovement.create({ data });

export const lastMovement = (subscription_id: string) =>
  prisma.revenueMovement.findFirst({ where: { subscription_id }, orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }] });

// ---- plans --------------------------------------------------------------------------------------------------------------

/** Plans are platform-level rows (no row-level policy). */
export const findPlan = (id: string) => prisma.plan.findUnique({ where: { id }, select: PLAN_SELECT });

export const publicPlans = () =>
  prisma.plan.findMany({ where: { status: 'active', is_public: true }, select: { ...PLAN_SELECT, sort_order: true }, orderBy: [{ sort_order: 'asc' }, { code: 'asc' }] });

// ---- organisation -------------------------------------------------------------------------------------------------------

export const findOrganization = (organization_id: string) =>
  prisma.organization.findUnique({
    where: { id: organization_id },
    select: {
      id: true, name: true, name_ar: true, tax_id: true, locale: true, country: true, status: true, status_cause: true, trial_ends_at: true, plan_id: true,
      branches: { where: { is_main: true }, select: { address: true, city: true, country: true }, take: 1 },
    },
  });

/** Audit 2026-10-19 (A12-01): whether the clinic's latest status change was an operator's (a person in the console). */
export const lastStatusChangeByOperator = async (organization_id: string): Promise<boolean> => {
  const last = await prisma.organizationStatusChange.findFirst({ where: { organization_id }, orderBy: { created_at: 'desc' }, select: { platform_admin_id: true } });
  return Boolean(last?.platform_admin_id);
};

export const findOwners = (organization_id: string) =>
  prisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });

// ---- saved cards --------------------------------------------------------------------------------------------------------

export const findActiveCard = (organization_id: string) => prisma.savedPaymentMethod.findFirst({ where: { organization_id, status: 'active' } });

/** Saves a new card as the clinic's only active one (the previous one is kept as *replaced*). */
export const saveCard = (organization_id: string, data: Omit<Prisma.SavedPaymentMethodUncheckedCreateInput, 'organization_id'>) =>
  prisma.$transaction(async (tx) => {
    await tx.savedPaymentMethod.updateMany({ where: { organization_id, status: 'active' }, data: { status: 'replaced' } });
    return tx.savedPaymentMethod.create({ data: { ...data, organization_id } });
  });

export const setExpiryNotices = (id: string, notices: Prisma.InputJsonValue) => prisma.savedPaymentMethod.update({ where: { id }, data: { expiry_notices: notices } });

// ---- invoices -----------------------------------------------------------------------------------------------------------

export const INVOICE_INCLUDE = {
  lines: { orderBy: { sort_order: 'asc' } },
  payments: { orderBy: { created_at: 'asc' } },
  credit_notes: { orderBy: { created_at: 'asc' } },
} as const;

export type InvoiceRow = Prisma.PlatformInvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

export const createInvoice = (
  data: Omit<Prisma.PlatformInvoiceUncheckedCreateInput, 'lines'>,
  lines: Omit<Prisma.PlatformInvoiceLineUncheckedCreateInput, 'invoice_id' | 'organization_id'>[]
) =>
  prisma.platformInvoice.create({
    data: { ...data, lines: { create: lines.map((line) => ({ ...line, organization_id: data.organization_id })) } },
    include: INVOICE_INCLUDE,
  });

export const findInvoice = (id: string, organization_id: string) => prisma.platformInvoice.findFirst({ where: { id, organization_id }, include: INVOICE_INCLUDE });

export const listInvoices = (organization_id: string, take = 24) =>
  prisma.platformInvoice.findMany({
    where: { organization_id, status: { not: 'draft' } },
    orderBy: [{ issue_date: 'desc' }, { created_at: 'desc' }],
    take,
    select: { id: true, number: true, kind: true, status: true, issue_date: true, due_date: true, total: true, amount_paid: true, einvoice_type: true, einvoice_status: true },
  });

/** The open (issued, unpaid) invoice of a subscription, oldest first. */
/** Unpaid checkout drafts of a subscription (a new checkout replaces them). */
export const findDrafts = (subscription_id: string) => prisma.platformInvoice.findMany({ where: { subscription_id, status: 'draft' }, select: { id: true } });

export const findOpenInvoice = (subscription_id: string) =>
  prisma.platformInvoice.findFirst({ where: { subscription_id, status: 'issued' }, orderBy: { created_at: 'asc' }, include: INVOICE_INCLUDE });

/**
 * Audit 2026-10-19 (AUD-17): the subscription's invoice for the period starting at `period_start` (not void) — a renewal
 * finds the one an interrupted run already made instead of invoicing the period twice (a unique index backs this).
 */
export const findPeriodInvoice = (subscription_id: string, period_start: Date) =>
  prisma.platformInvoice.findFirst({ where: { subscription_id, kind: 'subscription', period_start, status: { not: 'void' } }, include: INVOICE_INCLUDE });

export const updateInvoice = (id: string, data: Prisma.PlatformInvoiceUncheckedUpdateInput) => prisma.platformInvoice.update({ where: { id }, data, include: INVOICE_INCLUDE });

/**
 * Marks an issued invoice paid once — false when it was paid (or voided) already. 044 (audit FIN-01): `paidBy` records
 * which payment paid it, so a confirmed payment can tell "applied" from "never applied" after a stop between the two.
 */
export const markInvoicePaid = async (id: string, amount: Prisma.Decimal | string, at: Date, paidBy: string | null = null): Promise<boolean> =>
  (await prisma.platformInvoice.updateMany({ where: { id, status: 'issued' }, data: { status: 'paid', amount_paid: amount, paid_at: at, paid_by_payment_id: paidBy } })).count === 1;

/**
 * 044 (MVP v1.42 rule B5; audit FIN-01): a pending payment settled and, when it succeeded, its issued invoice marked paid
 * by it — in one transaction, so a stop can never leave the money taken and the invoice open. `not_pending`: another
 * writer settled the payment first (nothing written); `settled`: settled, nothing to pay (a decline, or the invoice is no
 * longer issued — the caller applies or gives it back).
 */
export const settleAndMarkPaid = (
  payment: { id: string; amount: Prisma.Decimal },
  settle: Prisma.PlatformPaymentUncheckedUpdateInput & { status: 'succeeded' | 'failed' | 'canceled' },
  invoice_id: string,
  at: Date
): Promise<'not_pending' | 'settled' | 'paid'> =>
  prisma.$transaction(async (tx) => {
    if ((await tx.platformPayment.updateMany({ where: { id: payment.id, status: 'pending' }, data: settle })).count !== 1) return 'not_pending' as const;
    if (settle.status !== 'succeeded') return 'settled' as const;
    const marked = await tx.platformInvoice.updateMany({
      where: { id: invoice_id, status: 'issued' },
      data: { status: 'paid', amount_paid: payment.amount, paid_at: at, paid_by_payment_id: payment.id },
    });
    return marked.count === 1 ? ('paid' as const) : ('settled' as const);
  });

/**
 * Audit 2026-10-19 (AUD-16): voids the invoice only while it is still `status` and not shared with the tax authority —
 * false when a payment, an issue or a report got there first.
 */
export const voidIfOpen = async (id: string, status: 'draft' | 'issued', reason: string): Promise<boolean> =>
  (
    await prisma.platformInvoice.updateMany({
      where: { id, status, OR: [{ einvoice_status: null }, { einvoice_status: { in: ['pending', 'rejected'] } }] },
      data: { status: 'void', void_reason: reason },
    })
  ).count === 1;

/**
 * Audit 2026-10-19 (AUD-16): a bank transfer received — the invoice is marked paid and its payment recorded in one
 * transaction, or nothing is written (`null`) when the invoice is no longer open.
 */
export const payInvoiceByTransfer = (invoice: { id: string; total: Prisma.Decimal }, payment: Prisma.PlatformPaymentUncheckedCreateInput, at: Date) =>
  prisma.$transaction(async (tx) => {
    const id = crypto.randomUUID();
    const marked = await tx.platformInvoice.updateMany({ where: { id: invoice.id, status: 'issued' }, data: { status: 'paid', amount_paid: invoice.total, paid_at: at, paid_by_payment_id: id } });
    if (marked.count !== 1) return null;
    return tx.platformPayment.create({ data: { ...payment, id } });
  });

/** Locks an invoice row for the transaction (`FOR UPDATE`) and returns its status and total, or `null`. */
export const lockInvoice = async (tx: Prisma.TransactionClient, id: string) => {
  const rows = await tx.$queryRaw<{ status: string; total: Prisma.Decimal }[]>`SELECT "status"::text AS "status", "total" FROM "platform_invoices" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return rows[0] ?? null;
};

/** What the invoice's credit notes add up to, read inside `tx` (after `lockInvoice`). */
export const creditedTotal = async (tx: Prisma.TransactionClient, invoice_id: string): Promise<string> =>
  String((await tx.platformCreditNote.aggregate({ where: { invoice_id }, _sum: { total: true } }))._sum.total ?? '0');

/**
 * Numbers an invoice or credit note and gives it its place in the ZATCA chain in one transaction (rule B16): the yearly
 * counter, the chain row locked `FOR UPDATE`, then `fill` computes the e-invoice data from (number, counter, previous
 * hash) and the document is written with the chain's new last hash.
 *
 * Audit 2026-10-19 (AUD-12): `guard` runs first and locks the document's own invoice row — a second issuer waits there,
 * then finds it issued (or its credit used up) and writes nothing: `null`, the counter and the chain untouched. Lock order
 * is always invoice → counter → chain.
 */
export const issueInChain = async <T>(
  counterName: string,
  numberOf: (n: number) => string,
  fill: (place: { number: string; icv: bigint; pih: string }) => { hash: string; write: (tx: Prisma.TransactionClient) => Promise<T> },
  guard: (tx: Prisma.TransactionClient) => Promise<boolean>
): Promise<T | null> =>
  prisma.$transaction(async (tx) => {
    if (!(await guard(tx))) return null;
    const counter = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO "platform_counters" ("name", "value") VALUES (${counterName}, 1)
      ON CONFLICT ("name") DO UPDATE SET "value" = "platform_counters"."value" + 1
      RETURNING "value"`;
    // The chain row is created by the migration; recreated here with the initial hash if it was ever removed (a reset database).
    await tx.$executeRaw`INSERT INTO "einvoice_chains" ("id", "counter", "last_hash") VALUES (1, 0, ${INITIAL_PIH}) ON CONFLICT ("id") DO NOTHING`;
    const chain = await tx.$queryRaw<{ counter: bigint; last_hash: string }[]>`SELECT "counter", "last_hash" FROM "einvoice_chains" WHERE "id" = 1 FOR UPDATE`;
    const icv = BigInt(chain[0].counter) + 1n;
    const filled = fill({ number: numberOf(counter[0].value), icv, pih: chain[0].last_hash });
    const result = await filled.write(tx);
    await tx.$executeRaw`UPDATE "einvoice_chains" SET "counter" = ${icv}, "last_hash" = ${filled.hash} WHERE "id" = 1`;
    return result;
  });

export const createCreditNote = (data: Prisma.PlatformCreditNoteUncheckedCreateInput) => prisma.platformCreditNote.create({ data });

export const updateCreditNote = (id: string, data: Prisma.PlatformCreditNoteUncheckedUpdateInput) => prisma.platformCreditNote.update({ where: { id }, data });

// ---- payments -----------------------------------------------------------------------------------------------------------

export const createPayment = (data: Prisma.PlatformPaymentUncheckedCreateInput) => prisma.platformPayment.create({ data });

export const findPayment = (id: string, organization_id: string) => prisma.platformPayment.findFirst({ where: { id, organization_id } });

export const updatePayment = (id: string, data: Prisma.PlatformPaymentUncheckedUpdateInput) => prisma.platformPayment.update({ where: { id }, data });

/** Settles a pending payment once — false when another callback settled it first. */
export const settlePayment = async (id: string, data: Prisma.PlatformPaymentUncheckedUpdateInput): Promise<boolean> =>
  (await prisma.platformPayment.updateMany({ where: { id, status: 'pending' }, data })).count === 1;

/**
 * Audit 2026-10-19 (AUD-11, A12-02): the invoice's off-session charge left pending by an interrupted attempt (the gateway
 * timed out or the process stopped) — the next attempt resumes it under the same idempotency key instead of charging anew.
 */
export const findPendingAttempt = (invoice_id: string) =>
  prisma.platformPayment.findFirst({ where: { invoice_id, method: 'card', status: 'pending', save_card: false, checkout_session: null }, orderBy: { created_at: 'desc' } });

/** Audit 2026-10-19 (AUD-16): records a refund on the payment inside `tx` only if nothing was refunded since `from` was read. */
export const recordRefund = async (tx: Prisma.TransactionClient, id: string, from: string, to: string, status: 'refunded' | 'partially_refunded'): Promise<boolean> =>
  (await tx.platformPayment.updateMany({ where: { id, refunded_amount: from }, data: { refunded_amount: to, status } })).count === 1;

export const succeededPaymentsOf = (invoice_id: string) => prisma.platformPayment.findMany({ where: { invoice_id, status: 'succeeded' }, orderBy: { created_at: 'asc' } });

/** 044 (review): the payments of an invoice that took money at some point — succeeded, whether refunded since or not. */
export const confirmedPaymentsOf = (invoice_id: string) =>
  prisma.platformPayment.findMany({ where: { invoice_id, status: { in: ['succeeded', 'partially_refunded', 'refunded'] } }, orderBy: { created_at: 'asc' } });

/** 044 (review): records `payment_id` as the payer of a paid invoice that has none yet — false when one was recorded meanwhile. */
export const claimPayer = async (invoice_id: string, payment_id: string): Promise<boolean> =>
  (await prisma.platformInvoice.updateMany({ where: { id: invoice_id, status: 'paid', paid_by_payment_id: null }, data: { paid_by_payment_id: payment_id } })).count === 1;

/** 044 (review): the event kinds that change a subscription's plan. */
export const PLAN_CHANGE_EVENTS = ['upgraded', 'operator_change', 'change_applied'];

/** 044 (review): whether the subscription's plan changed after `since` (an upgrade, a change at renewal, an operator's change). */
export const planChangedSince = async (subscription_id: string, since: Date): Promise<boolean> =>
  (await prisma.subscriptionEvent.count({ where: { subscription_id, kind: { in: PLAN_CHANGE_EVENTS }, created_at: { gte: since } } })) > 0;

/** 044 (review): whether the subscription has an invoice made after `created_at` (in any status, a voided one included). */
export const newerInvoiceExists = async (subscription_id: string, created_at: Date): Promise<boolean> =>
  (await prisma.platformInvoice.count({ where: { subscription_id, created_at: { gt: created_at } } })) > 0;

/** 044 (audit FIN-02): the subscription's upgrade invoices not paid yet (an attempt still to resume or settle), oldest first. */
export const findOpenProrations = (subscription_id: string) =>
  prisma.platformInvoice.findMany({ where: { subscription_id, kind: 'proration', status: { in: ['draft', 'issued'] } }, orderBy: { created_at: 'asc' }, include: INVOICE_INCLUDE });
