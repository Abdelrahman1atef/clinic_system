import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import type { Tx } from './invoice.repository';

export const lockKey = (tx: Tx, scope: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;

export const findSettlement = (tx: Tx, organization_id: string, actor_id: string, idempotency_key: string) =>
  tx.invoiceSettlement.findFirst({ where: { organization_id, actor_id, idempotency_key } });

export const findSettlementById = (tx: Tx, organization_id: string, id: string) =>
  tx.invoiceSettlement.findFirst({ where: { organization_id, id } });

export const episodeContextsForInvoices = async (tx: Tx, organizationId: string, invoiceIds: readonly string[]) => {
  const ids = [...new Set(invoiceIds)].sort();
  if (ids.length === 0) return [];
  return tx.$queryRaw<{ invoice_id: string; episode_id: string; revision: number; status: string; responsible_provider_id: string; responsible_receptionist_id: string | null }[]>`
    SELECT i.id AS invoice_id, ce.id AS episode_id, ce.revision, ce.status::text AS status,
      ce.responsible_provider_id, ce.responsible_receptionist_id
    FROM invoices i
    JOIN care_episodes ce ON ce.encounter_id = i.encounter_id OR ce.appointment_id = i.appointment_id
    WHERE i.organization_id = ${organizationId}::uuid AND i.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY ce.id ASC, i.id ASC`;
};

export const createSettlement = (tx: Tx, data: Prisma.InvoiceSettlementUncheckedCreateInput) =>
  tx.invoiceSettlement.create({ data });

export const finishSettlement = (tx: Tx, organization_id: string, id: string, result: Prisma.InputJsonValue, amount: string) =>
  tx.invoiceSettlement.update({ where: { id, organization_id }, data: { result, amount } });

export const findAppliedCredit = (tx: Tx | undefined, organization_id: string, invoiceId: string) =>
  Promise.all([
    (tx ?? prisma).patientCreditApplication.aggregate({ where: { organization_id, source_invoice_id: invoiceId }, _sum: { amount: true } }),
    (tx ?? prisma).patientCreditApplication.aggregate({ where: { organization_id, target_invoice_id: invoiceId }, _sum: { amount: true } }),
  ]);

/** The applications of invoices the reader already sees; the other invoice's number is masked by the presenter when out of branch. */
export const applicationsFor = (organization_id: string, ids: string[]) =>
  prisma.patientCreditApplication.findMany({
    where: {
      organization_id,
      OR: [{ source_invoice_id: { in: ids } }, { target_invoice_id: { in: ids } }],
    },
    include: {
      source_invoice: { select: { invoice_number: true } },
      target_invoice: { select: { invoice_number: true } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

export const createApplication = (tx: Tx, data: Prisma.PatientCreditApplicationUncheckedCreateInput) =>
  tx.patientCreditApplication.create({ data });

export const issuedDiscount = (tx: Tx, organization_id: string, invoice_id: string) =>
  tx.creditNote.aggregate({
    // Every patient note not tied to a line counts as a discount toward the ceiling: the settlement's own notes and the
    // invoice-level notes of POST /invoices/:id/credit-notes (rule 49 (b): prior discounts are part of the cap check).
    where: { organization_id, invoice_id, invoice_item_id: null, procedure_id: null },
    _sum: { patient_amount: true, patient_tax: true },
  });

export const createDiscountRequest = (tx: Tx, data: Prisma.InvoiceDiscountRequestUncheckedCreateInput) =>
  tx.invoiceDiscountRequest.create({ data });

export const expireDiscountRequests = async (organization_id: string, tx: Tx | undefined = undefined) => {
  const db = tx ?? prisma;
  const now = new Date();
  const result = await db.invoiceDiscountRequest.updateMany({ where: { organization_id, status: 'requested', expires_at: { lte: now } }, data: { status: 'expired' } });
  const linked = await db.invoiceDiscountRequest.findMany({
    where: { organization_id, status: 'expired', expires_at: { lte: now }, care_financial_request_id: { not: null } },
    select: { care_financial_request_id: true },
  });
  const ids = linked.flatMap((row) => row.care_financial_request_id ? [row.care_financial_request_id] : []);
  if (ids.length) await db.careFinancialRequest.updateMany({ where: { organization_id, id: { in: ids }, status: 'pending' }, data: { status: 'expired' } });
  return result;
};

export const findDiscountRequest = (organization_id: string, id: string, tx?: Tx) =>
  (tx ?? prisma).invoiceDiscountRequest.findFirst({ where: { organization_id, id }, include: { settlement: true } });

export const decideDiscountRequest = (
  tx: Tx, organization_id: string, id: string, data: Prisma.InvoiceDiscountRequestUncheckedUpdateManyInput,
) => tx.invoiceDiscountRequest.updateMany({ where: { organization_id, id, status: 'requested' }, data });

export const listDiscountRequests = async (where: Prisma.InvoiceDiscountRequestWhereInput, skip: number, take: number) => {
  const [items, total] = await Promise.all([
    prisma.invoiceDiscountRequest.findMany({
      where, skip, take, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: { invoice: { select: { invoice_number: true } }, settlement: { select: { disposition: true } } },
    }),
    prisma.invoiceDiscountRequest.count({ where }),
  ]);
  return { items, total, skip, take };
};
