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
  payment_method: { select: { id: true, brand: true, last4: true, exp_month: true, exp_year: true, token_sealed: true, provider: true } },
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

export const updateInvoice = (id: string, data: Prisma.PlatformInvoiceUncheckedUpdateInput) => prisma.platformInvoice.update({ where: { id }, data, include: INVOICE_INCLUDE });

/** Marks an issued invoice paid once — false when it was paid (or voided) already. */
export const markInvoicePaid = async (id: string, amount: Prisma.Decimal | string, at: Date): Promise<boolean> =>
  (await prisma.platformInvoice.updateMany({ where: { id, status: 'issued' }, data: { status: 'paid', amount_paid: amount, paid_at: at } })).count === 1;

/**
 * Numbers an invoice or credit note and gives it its place in the ZATCA chain in one transaction (rule B16): the yearly
 * counter, the chain row locked `FOR UPDATE`, then `fill` computes the e-invoice data from (number, counter, previous
 * hash) and the document is written with the chain's new last hash.
 */
export const issueInChain = async <T>(
  counterName: string,
  numberOf: (n: number) => string,
  fill: (place: { number: string; icv: bigint; pih: string }) => { hash: string; write: (tx: Prisma.TransactionClient) => Promise<T> }
): Promise<T> =>
  prisma.$transaction(async (tx) => {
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

export const succeededPaymentsOf = (invoice_id: string) => prisma.platformPayment.findMany({ where: { invoice_id, status: 'succeeded' }, orderBy: { created_at: 'asc' } });
