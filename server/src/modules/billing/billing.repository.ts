import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { parseDate } from '../../shared/time';

/** 022 US9-US10 (MVP v1.17 §12 rule 23): the overdue sweep and the two read-only money reports. */

export const organizations = (organization_id?: string) =>
  prisma.organization.findMany({ where: organization_id ? { id: organization_id } : {}, select: { id: true, timezone: true } });

/**
 * Rule 23: issued and partially paid invoices past their due date that still carry a patient balance become overdue (what was
 * paid does not matter; an insurer balance alone does not make one overdue). Returns how many changed.
 */
export const markOverdueIn = async (organization_id: string, today: string) =>
  (
    await prisma.invoice.updateMany({
      where: { organization_id, status: { in: ['issued', 'partially_paid'] }, due_date: { lt: parseDate(today) }, patient_balance: { gt: 0 } },
      data: { status: 'overdue' },
    })
  ).count;

/** The day's payment and refund rows of a branch's invoices. */
export const findDayPayments = (organization_id: string, branch_id: string, day: string) =>
  prisma.payment.findMany({
    where: { organization_id, payment_date: parseDate(day), invoice: { branch_id } },
    include: {
      receiver: { select: PERSON_SELECT },
      invoice: { select: { id: true, invoice_number: true } },
      patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

export const branchOf = (id: string, organization_id: string) => prisma.branch.findFirst({ where: { id, organization_id }, select: { id: true } });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: PERSON_SELECT });

/** The organisation's active providers — the *Provider income* picker for readers who may look at anyone's income. */
export const findProviders = (organization_id: string) =>
  prisma.user.findMany({ where: { organization_id, is_provider: true, status: 'active' }, select: PERSON_SELECT, orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }] });

const BILLED = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] as const;

/** Issued invoices of a provider's visits whose issue instant falls in the window (the caller narrows by local date), with their lines. */
export const findBilled = (organization_id: string, provider_id: string, from: Date, to: Date) =>
  prisma.invoice.findMany({
    where: { organization_id, status: { in: [...BILLED] }, issued_at: { gte: from, lte: to }, encounter: { provider_id } },
    select: {
      id: true,
      issued_at: true,
      total: true,
      encounter: { select: { visit_category: true } },
      items: { select: { service_id: true, line_kind: true, description: true, quantity: true, total: true } },
    },
  });

/** Payment and refund rows on a provider's invoices by payment date. */
export const findCollected = (organization_id: string, provider_id: string, from: string, to: string) =>
  prisma.payment.findMany({
    where: { organization_id, payment_date: { gte: parseDate(from), lte: parseDate(to) }, invoice: { encounter: { provider_id } } },
    select: { kind: true, amount: true, payment_date: true },
  });
