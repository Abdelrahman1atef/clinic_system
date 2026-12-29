import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { changeCurrency } from '../../shared/currency-lock';

const SETTINGS_SELECT = {
  vat_rate: true, vat_exempt_citizens: true, default_new_consultation_fee: true, default_follow_up_fee: true, payment_terms_days: true, currency: true, tax_id: true,
  // 037 (MVP v1.33 §12 rule 30): the clinic's maximum invoice discount.
  max_discount_pct: true,
  // 039 (MVP v1.35 §12 rule 33): payment before the waiting room.
  checkin_payment_required: true, checkin_payment_rule: true,
  // 049 (MVP v1.47 §5 SR3): the first save of these settings.
  billing_confirmed_at: true,
  // Owner decision 2026-12-29: the clinic's price for each numbered follow-up in its window.
  follow_up_fees: { select: { sequence: true, amount: true }, orderBy: { sequence: 'asc' } },
} as const;

export const findSettings = (organization_id: string, tx?: Prisma.TransactionClient) =>
  (tx ?? prisma).organization.findUnique({ where: { id: organization_id }, select: SETTINGS_SELECT });

/**
 * F1 (audit C5-20): one transaction that holds the clinic's currency lock exclusively (shared/currency-lock.ts) - the check for money records
 * and the write of the new currency both run on its `tx`, so an invoice or payment made at the same moment is either seen or waits.
 */
export const inCurrencyChange = <T>(organization_id: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await changeCurrency(tx, organization_id);
    return fn(tx);
  });

/** One transaction for the settings save and the ladder it carries, so a half-written ladder cannot outlive a failed save. */
export const inTransaction = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => prisma.$transaction(fn);

/**
 * Owner decision 2026-12-29: the ladder is replaced whole, because the rows are the card's fields in its order - a clinic that lowers
 * its follow-up count has fewer of them, and one that raises it has more. Deleting first is what makes the table match the screen;
 * the unique (organization, sequence) key still refuses a half-written list that repeats a number.
 */
export const replaceFollowUpFees = async (
  organization_id: string,
  rows: { sequence: number; amount: number }[],
  tx?: Prisma.TransactionClient,
): Promise<void> => {
  const db = tx ?? prisma;
  await db.followUpFee.deleteMany({ where: { organization_id } });
  if (rows.length > 0) {
    await db.followUpFee.createMany({ data: rows.map((row) => ({ organization_id, sequence: row.sequence, amount: row.amount })) });
  }
};

export const updateSettings = (organization_id: string, data: Prisma.OrganizationUpdateInput, tx?: Prisma.TransactionClient) =>
  (tx ?? prisma).organization.update({ where: { id: organization_id }, data, select: SETTINGS_SELECT });

/**
 * Owner 2026-10-23 (MVP v1.37 §12 rule 34): whether the clinic already has money records in its currency — an issued
 * invoice (any status but draft or cancelled), a payment, or an activated accounting book.
 */
export const hasMoneyRecords = async (organization_id: string, tx?: Prisma.TransactionClient) => {
  const db = tx ?? prisma;
  const issued = await db.invoice.findFirst({ where: { organization_id, status: { notIn: ['draft', 'cancelled'] } }, select: { id: true } });
  if (issued) return true;
  const payment = await db.payment.findFirst({ where: { organization_id }, select: { id: true } });
  if (payment) return true;
  return !!(await db.accountingBook.findFirst({ where: { organization_id, activated_at: { not: null } }, select: { id: true } }));
};

/** The citizen exemption compares with the branch country (the organisation has none). */
export const branchCountry = async (branch_id: string) => (await prisma.branch.findUnique({ where: { id: branch_id }, select: { country: true } }))?.country ?? null;

const FEE_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, is_provider: true, new_consultation_fee: true, follow_up_fee: true } as const;

/** 049 (MVP v1.47 §5 SR1): invited providers too — the *Finish setup* list asks their fees before they join. */
export const findProviders = (organization_id: string) =>
  prisma.user.findMany({
    where: { organization_id, is_provider: true, status: { in: ['active', 'invited'] } },
    select: FEE_SELECT,
    orderBy: [{ first_name: 'asc' }, { id: 'asc' }],
  });

export const findUser = (id: string, organization_id: string) => prisma.user.findFirst({ where: { id, organization_id }, select: FEE_SELECT });

export const updateFees = (id: string, data: Prisma.UserUpdateInput) => prisma.user.update({ where: { id }, data, select: FEE_SELECT });
