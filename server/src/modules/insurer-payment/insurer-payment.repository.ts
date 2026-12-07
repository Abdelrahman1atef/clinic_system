import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';

/** 022 US8 (MVP v1.17 §12 rules 18, 22): insurer payments and their allocations, and the receivables read. The invoices are locked and re-settled by the service. */

export type Tx = Prisma.TransactionClient;

const PAYMENT_INCLUDE = {
  allocations: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
  insurance_company: { select: { id: true, name: true, name_ar: true } },
  receiver: { select: PERSON_SELECT },
} satisfies Prisma.InsurerPaymentInclude;

export type InsurerPaymentRow = Prisma.InsurerPaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

export const findCompany = (id: string, organization_id: string) =>
  prisma.insuranceCompany.findFirst({ where: { id, organization_id }, select: { id: true, name: true, name_ar: true } });

export const listAdjudications = (organization_id: string, branch_ids?: readonly string[]) => prisma.insurerAdjudication.findMany({
  where: { organization_id, ...(branch_ids ? { invoice: { branch_id: { in: [...branch_ids] } } } : {}) },
  include: { invoice: { select: { id: true, invoice_number: true, status: true, branch_id: true, patient_balance: true, insurer_balance: true,
    patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    insurance_company: { select: { id: true, name: true, name_ar: true } } } },
    actor: { select: PERSON_SELECT }, resolutions: { orderBy: [{ decided_on: 'asc' }, { created_at: 'asc' }] } },
  orderBy: [{ decided_on: 'desc' }, { created_at: 'desc' }], take: 200,
});

export const listAdjudicationPostingEvents = (organization_id: string, sourceIds: string[]) => prisma.accountingSourceEvent.findMany({
  where: { organization_id, source_kind: 'insurer_adjudication', event_kind: 'decision', source_id: { in: sourceIds } },
  select: { source_id: true, status: true, last_error_code: true },
});

const RECEIVABLE = ['issued', 'partially_paid', 'overdue'] as const;
/** Every issued, not cancelled status — a credit due can sit on a `paid` (or `refunded`) invoice. */
const BILLED = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] as const;

/**
 * The company's issued invoices whose insurer balance is not zero, oldest first: what it still owes (balance above zero, an open
 * invoice) and what the clinic owes it back (below zero — a credit note on a share it had already paid, rule 20). `own_provider_id`
 * is a doctor's summary scope.
 */
export const findReceivables = (insurance_company_id: string, organization_id: string, own_provider_id?: string, branch_ids?: readonly string[]) =>
  prisma.invoice.findMany({
    where: {
      organization_id,
      insurance_company_id,
      // 047 (MVP v1.45 §6 rule 35): a member limited to their branches sees those branches' invoices.
      ...(branch_ids ? { branch_id: { in: [...branch_ids] } } : {}),
      OR: [
        { status: { in: [...RECEIVABLE] }, insurer_balance: { gt: 0 } },
        { status: { in: [...BILLED] }, insurer_balance: { lt: 0 } },
      ],
      ...(own_provider_id ? { encounter: { provider_id: own_provider_id } } : {}),
    },
    select: {
      id: true, invoice_number: true, invoice_date: true, due_date: true, status: true, total: true, insurer_total: true, insurer_paid: true, insurer_balance: true,
      patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ invoice_date: 'asc' }, { created_at: 'asc' }, { id: 'asc' }],
  });

export const createPayment = (tx: Tx, data: Prisma.InsurerPaymentUncheckedCreateInput) => tx.insurerPayment.create({ data });

export const createAllocation = (tx: Tx, data: Prisma.InsurerPaymentAllocationUncheckedCreateInput) => tx.insurerPaymentAllocation.create({ data });

/** Audit C5-17 (D15): the allocations a payment made - the invoices to give them back to. */
export const findAllocations = (tx: Tx, insurer_payment_id: string) =>
  tx.insurerPaymentAllocation.findMany({ where: { insurer_payment_id }, select: { invoice_id: true }, orderBy: { invoice_id: 'asc' } });

/** Marks a payment reversed once (compare-and-set): `count` 0 = it already was. */
export const markReversed = (tx: Tx, id: string, data: { reversed_at: Date; reversed_by: string; reversal_reason: string }) =>
  tx.insurerPayment.updateMany({ where: { id, reversed_at: null }, data });

export const findPayment = (id: string, tx?: Tx) => (tx ?? prisma).insurerPayment.findUniqueOrThrow({ where: { id }, include: PAYMENT_INCLUDE });

export interface ListFilters {
  organization_id: string;
  /** 047 (MVP v1.45 §6 rule 35): the payments recorded in these branches (absent = every branch). */
  branch_ids?: readonly string[];
  insurance_company_id?: string;
  from?: Date;
  to?: Date;
}

const whereOf = (f: ListFilters): Prisma.InsurerPaymentWhereInput => ({
  organization_id: f.organization_id,
  ...(f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
  ...(f.insurance_company_id ? { insurance_company_id: f.insurance_company_id } : {}),
  ...(f.from || f.to ? { payment_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
});

export const findMany = (f: ListFilters, skip: number, take: number) =>
  prisma.insurerPayment.findMany({ where: whereOf(f), include: PAYMENT_INCLUDE, orderBy: [{ payment_date: 'desc' }, { created_at: 'desc' }, { id: 'desc' }], skip, take });

export const count = (f: ListFilters) => prisma.insurerPayment.count({ where: whereOf(f) });
