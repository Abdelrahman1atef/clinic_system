import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { fromUnits, toUnits } from '../../shared/currency-context';
import { PERSON_SELECT } from '../../shared/person';

/** v1.63.13 (MVP §12 rule 47): cash count rows and the cash sums behind them. The service decides; nothing here is a rule. */

export type Tx = Prisma.TransactionClient;

export const transaction = <T>(fn: (tx: Tx) => Promise<T>) => prisma.$transaction(fn);

const INCLUDE = {
  branch: { select: { id: true, name: true, name_ar: true } },
  cashier: { select: PERSON_SELECT },
  counter: { select: PERSON_SELECT },
  resolver: { select: PERSON_SELECT },
  voider: { select: PERSON_SELECT },
  custody_movements: { orderBy: { recorded_at: 'asc' as const } },
} satisfies Prisma.CashCountInclude;

export type CountRow = Prisma.CashCountGetPayload<{ include: typeof INCLUDE }>;

export const findCashier = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { ...PERSON_SELECT, employee_number: true } });

export const findById = (id: string, organization_id: string, tx?: Tx) => (tx ?? prisma).cashCount.findFirst({ where: { id, organization_id }, include: INCLUDE });

/** The latest LIVE (not voided) count of a cashier in a branch: the boundary of the next period and the source of the next opening. */
export const findLatestLive = (organization_id: string, cashier_id: string, branch_id: string, tx?: Tx) =>
  (tx ?? prisma).cashCount.findFirst({ where: { organization_id, cashier_id, branch_id, voided_at: null }, orderBy: [{ counted_at: 'desc' }, { id: 'desc' }] });

export interface ListFilters {
  organization_id: string;
  branch_ids?: readonly string[];
  branch_id?: string;
  cashier_id?: string;
  from?: Date;
  to?: Date;
  open?: boolean;
}

const whereOf = (f: ListFilters): Prisma.CashCountWhereInput => ({
  organization_id: f.organization_id,
  ...(f.branch_id ? { branch_id: f.branch_id } : f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
  ...(f.cashier_id ? { cashier_id: f.cashier_id } : {}),
  ...(f.from || f.to ? { counted_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
  // An open difference: a count that compared, differs, was not reviewed and is not voided.
  ...(f.open ? { is_baseline: false, resolution: null, voided_at: null, NOT: { difference: 0 } } : {}),
});

export const findMany = (f: ListFilters, skip: number, take: number) =>
  prisma.cashCount.findMany({ where: whereOf(f), include: INCLUDE, orderBy: [{ counted_at: 'desc' }, { id: 'desc' }], skip, take });

export const count = (f: ListFilters) => prisma.cashCount.count({ where: whereOf(f) });

export interface MethodSum {
  method: string;
  kind: 'payment' | 'refund';
  total: string;
}

/**
 * The payment and refund rows one person recorded on a branch's invoices in `[from, to)` - the instant of recording (`created_at`), never the
 * back-dated payment date - summed by method and kind. `from` is the previous live count's instant (null = from the beginning); `to` null = up to now.
 */
export const sumByMethod = async (organization_id: string, cashier_id: string, branch_id: string, from: Date | null, to: Date | null, tx?: Tx): Promise<MethodSum[]> => {
  const rows = await (tx ?? prisma).payment.groupBy({
    by: ['payment_method', 'kind'],
    where: {
      organization_id,
      received_by: cashier_id,
      invoice: { branch_id },
      ...(from || to ? { created_at: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    },
    _sum: { amount: true },
  });
  return rows.map((r) => ({ method: r.payment_method, kind: r.kind, total: (r._sum.amount ?? 0).toString() }));
};

/** Net physical cash removed from this cashier since the preceding count. The preceding count's handover
 * is excluded because its float already established the opening amount; movements from later-voided counts remain. */
export const sumCustodyOutflow = async (input: {
  organization_id: string; cashier_id: string; branch_id: string; from: Date; to: Date | null; excludeCountId: string;
}, tx?: Tx): Promise<string> => {
  const rows = await (tx ?? prisma).cashCustodyMovement.findMany({
    where: { organization_id: input.organization_id, cashier_id: input.cashier_id, branch_id: input.branch_id,
      recorded_at: { gte: input.from, ...(input.to ? { lt: input.to } : {}) },
      OR: [{ cash_count_id: null }, { cash_count_id: { not: input.excludeCountId } }] },
    include: { reverses: { select: { kind: true } } },
  });
  let units = 0;
  for (const row of rows) {
    const amount = toUnits(row.amount.toString());
    if (row.kind === 'handover_to_safe' || row.kind === 'disbursement') units += amount;
    else if (row.kind === 'correction' && (row.reverses?.kind === 'handover_to_safe' || row.reverses?.kind === 'disbursement')) units -= amount;
  }
  return fromUnits(units);
};

export const createCustodyMovement = (tx: Tx, data: Prisma.CashCustodyMovementUncheckedCreateInput) => tx.cashCustodyMovement.create({ data });

export const findCustodyMovement = (id: string, organization_id: string, tx?: Tx) => (tx ?? prisma).cashCustodyMovement.findFirst({
  where: { id, organization_id }, include: { cashier: { select: PERSON_SELECT }, recorder: { select: PERSON_SELECT }, reverses: true },
});

export const create = (tx: Tx, data: Prisma.CashCountUncheckedCreateInput) => tx.cashCount.create({ data, include: INCLUDE });

/** Compare-and-set: a review lands only on a live, unreviewed count. */
export const markReviewed = (tx: Tx, id: string, data: { resolution: 'explained' | 'accepted'; resolved_by: string; resolved_at: Date; resolution_note: string }) =>
  tx.cashCount.updateMany({ where: { id, resolution: null, voided_at: null }, data });

export const markVoided = (tx: Tx, id: string, data: { voided_by: string; voided_at: Date; void_reason: string }) =>
  tx.cashCount.updateMany({ where: { id, voided_at: null }, data });
