import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';

/** 022 (MVP v1.17 §12 rules 18-19): payment rows. The invoice is locked and re-settled by the service, through the invoice module. */

export type Tx = Prisma.TransactionClient;

const LIST_INCLUDE = {
  invoice: { select: { id: true, invoice_number: true, status: true } },
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  receiver: { select: PERSON_SELECT },
  // What was refunded of each payment — a page of the list may not hold the refund rows themselves.
  refunds: { select: { amount: true } },
} satisfies Prisma.PaymentInclude;

export type PaymentListRow = Prisma.PaymentGetPayload<{ include: typeof LIST_INCLUDE }>;
export type PaymentRow = Prisma.PaymentGetPayload<object>;

export const createPayment = (tx: Tx, data: Prisma.PaymentUncheckedCreateInput) => tx.payment.create({ data });

export const listAdvances = (where: Prisma.PatientAdvanceWhereInput, skip: number, take: number) => prisma.patientAdvance.findMany({
  where, include: { patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    applications: { include: { invoice: { select: { invoice_number: true } } } }, refunds: true, reversals: true }, orderBy: [{ received_on: 'desc' }, { created_at: 'desc' }], skip, take,
});

export const listAdvancePostingEvents = (organization_id: string, sourceIds: string[]) => prisma.accountingSourceEvent.findMany({
  where: { organization_id, source_kind: 'patient_advance', event_kind: 'movement', source_id: { in: sourceIds } },
  select: { source_id: true, source_version: true, status: true, last_error_code: true },
  orderBy: { source_version: 'desc' },
});

/** Audit FIN-13 (D6): the payment an `Idempotency-Key` was first used for in this organisation. */
export const findByIdempotencyKey = (tx: Tx, organization_id: string, idempotency_key: string) =>
  tx.payment.findFirst({ where: { organization_id, idempotency_key } });

/** The key of a payment older than its keep time is released so it can be used again. */
export const clearIdempotencyKey = (tx: Tx, id: string) => tx.payment.update({ where: { id }, data: { idempotency_key: null, idempotency_hash: null } });

export interface ListFilters {
  organization_id: string;
  from?: Date;
  to?: Date;
  method?: string;
  kind?: string;
  received_by?: string;
  patient_id?: string;
  invoice_id?: string;
  /** 047 (MVP v1.45 §6 rule 35): a branch-limited member's work list — the payments of their branches' invoices. */
  branch_ids?: readonly string[];
  /**
   * 050 (MVP v1.48 §20 (a)): a Payments Read (a) reader's work list — only the rows they recorded. ANDed with `received_by`, so
   * naming somebody else gives an empty list.
   */
  own_receiver?: string;
}

const whereOf = (f: ListFilters): Prisma.PaymentWhereInput => ({
  organization_id: f.organization_id,
  ...(f.own_receiver ? { AND: [{ received_by: f.own_receiver }] } : {}),
  ...(f.from || f.to ? { payment_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  ...(f.method ? { payment_method: f.method as Prisma.PaymentWhereInput['payment_method'] } : {}),
  ...(f.kind ? { kind: f.kind as Prisma.PaymentWhereInput['kind'] } : {}),
  ...(f.received_by ? { received_by: f.received_by } : {}),
  ...(f.patient_id ? { patient_id: f.patient_id } : {}),
  ...(f.invoice_id ? { invoice_id: f.invoice_id } : {}),
  ...(f.branch_ids ? { invoice: { branch_id: { in: [...f.branch_ids] } } } : {}),
});

export const findMany = (f: ListFilters, skip: number, take: number) =>
  prisma.payment.findMany({ where: whereOf(f), include: LIST_INCLUDE, orderBy: [{ payment_date: 'desc' }, { created_at: 'desc' }, { id: 'desc' }], skip, take });

export const count = (f: ListFilters) => prisma.payment.count({ where: whereOf(f) });

/** A payment row of the organisation (a refund row is one too — the service tells them apart by `kind`). */
export const findPayment = (id: string, organization_id: string, tx?: Tx) => (tx ?? prisma).payment.findFirst({ where: { id, organization_id } });

/** What has been refunded of a payment so far, in decimals (inside the refund's transaction). */
export const sumRefunded = async (tx: Tx, payment_id: string) => {
  const result = await tx.payment.aggregate({ where: { refund_of_payment_id: payment_id, kind: 'refund' }, _sum: { amount: true } });
  return result._sum.amount?.toString() ?? '0';
};

// ---- v1.63.12 (MVP §12 rule 46): the collection ticket -----------------------------------------------------------------------------

const PROVIDER_SELECT = { ...PERSON_SELECT, license_number: true } as const;
const ROOMED_APPOINTMENT = { select: { ticket_number: true, room: { select: { name: true } } } } as const;

const TICKET_INCLUDE = {
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  receiver: { select: { ...PERSON_SELECT, employee_number: true } },
  invoice: {
    select: {
      id: true,
      invoice_number: true,
      branch_id: true,
      appointment_id: true,
      file_type: true,
      bill_as: true,
      discount_pct: true,
      discount_amount: true,
      discount_type: true,
      copay_pct: true,
      total: true,
      patient_total: true,
      insurer_total: true,
      einvoice_mode: true,
      einvoice_qr: true,
      // #446: the Phase 1 QR is only the invoice's own print when the invoice carries its seller row too (see `buildTicket`).
      einvoice_seller: true,
      organization: { select: { name: true, name_ar: true, tax_id: true, license_number: true, currency: true, timezone: true } },
      insurance_company: { select: { name: true, name_ar: true } },
      encounter: { select: { provider: { select: PROVIDER_SELECT }, appointment: ROOMED_APPOINTMENT } },
      treatment_plan: { select: { provider: { select: PROVIDER_SELECT } } },
      appointment: { select: { ticket_number: true, room: { select: { name: true } }, provider: { select: PROVIDER_SELECT } } },
      // what the account stood at when this payment was taken is worked out from the rows up to it (the answer never follows later ones)
      payments: { select: { id: true, kind: true, amount: true, created_at: true }, orderBy: [{ created_at: 'asc' as const }, { id: 'asc' as const }] },
      credit_notes: { select: { patient_amount: true, created_at: true } },
      credit_received: { select: { amount: true, created_at: true } },
      credit_sent: { select: { amount: true, created_at: true } },
    },
  },
} satisfies Prisma.PaymentInclude;

export type TicketRow = Prisma.PaymentGetPayload<{ include: typeof TICKET_INCLUDE }>;

/** A payment of the organisation with everything its ticket prints (rule 46). */
export const findForTicket = (id: string, organization_id: string) => prisma.payment.findFirst({ where: { id, organization_id }, include: TICKET_INCLUDE });
