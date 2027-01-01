/**
 * 079 WP-16 T103-01 (G59, FR-062, FR-064, INV-04): which lots a movement takes, where they sit, and what the movement records about them.
 *
 * Three things live here and nowhere else, because a screen, a movement and a reversal that each answered them their own way are how the same stock ends up
 * described two different ways:
 *
 * 1. **FEFO** - first expired, first out - is the order a movement takes lots in. It is a *physical* selection: which batch leaves the shelf. It is
 *    deliberately independent of the cost method, which is FIFO or moving average over `accounting_stock_layers` (INV-04 asks for exactly that). A lot is
 *    not a cost layer: the layer carries the money and is keyed on the receipt line, the lot carries the batch and is keyed on the supplier's number.
 *    Consuming an old lot and costing it from a newer layer is a real state, and the two readings have to be able to disagree.
 *
 * 2. **The shelf detail** - `accounting_stock_lot_allocations` - is the lot dimension of a shelf allocation. It may not exceed the allocation it sits under
 *    and may not go negative, and the difference between the two is stock with no lot behind it: what predates lots, which is untracked and issuable.
 *
 * 3. **The record** - `accounting_stock_lot_movements` - is what a movement did to the lots, signed and per shelf, so a reversal can put back the exact
 *    batch it took rather than a quantity with no lot behind it.
 */
import type { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';

/** One lot's quantity on one shelf (or across a branch, when the caller asks for no shelf). */
export type LotQuantity = { lot_id: string; lot_number: string; expires_on: Date | null; quantity_milli: bigint };

/** The four columns that identify a lot's stock in one book. */
export type LotStockKey = { organizationId: string; bookId: string; itemId: string; branchId: string };

const dayOf = (value: Date): string => value.toISOString().slice(0, 10);

/** How much of this stock a lot accounts for at all. The difference from the balance is the grandfathered, untracked quantity. */
export const lotDetailMilli = (lots: readonly LotQuantity[]): bigint => lots.reduce((sum, lot) => sum + lot.quantity_milli, 0n);

/**
 * The order a selection takes lots in: the soonest expiry first, a lot with no expiry after every dated one, and the number then the id to break a tie - so
 * the same shelf answers the same order twice, which is what makes a case about it possible at all.
 */
export const fefoOrder = (lots: readonly LotQuantity[]): LotQuantity[] =>
  lots
    .filter((lot) => lot.quantity_milli > 0n)
    .sort((left, right) => {
      const leftDay = left.expires_on ? dayOf(left.expires_on) : null;
      const rightDay = right.expires_on ? dayOf(right.expires_on) : null;
      if (leftDay !== rightDay) {
        if (leftDay === null) return 1;
        if (rightDay === null) return -1;
        return leftDay < rightDay ? -1 : 1;
      }
      if (left.lot_number !== right.lot_number) return left.lot_number < right.lot_number ? -1 : 1;
      return left.lot_id < right.lot_id ? -1 : left.lot_id > right.lot_id ? 1 : 0;
    });

export type LotPick = { lot_id: string; quantity_milli: bigint };

/**
 * The lots a quantity is taken from, in FEFO order, up to what the shelf actually holds in lots. Whatever the picks do not cover is the untracked remainder of
 * that shelf - stock with no lot behind it - and it is left to the caller, because whether that remainder may be used is a question about the stock, not about
 * the order.
 */
export const pickLots = (lots: readonly LotQuantity[], quantity: bigint): LotPick[] => {
  const picks: LotPick[] = [];
  let remaining = quantity;
  for (const lot of fefoOrder(lots)) {
    if (remaining <= 0n) break;
    const take = remaining < lot.quantity_milli ? remaining : lot.quantity_milli;
    picks.push({ lot_id: lot.lot_id, quantity_milli: take });
    remaining -= take;
  }
  return picks;
};

/** The lot detail of one balance: every shelf and lot, or one shelf's, with the number and the date a person reads. */
export const lotQuantitiesOf = async (tx: Prisma.TransactionClient, key: LotStockKey & { locationId?: string }): Promise<LotQuantity[]> => {
  const rows = await tx.accountingStockLotAllocation.findMany({
    where: { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId,
      ...(key.locationId ? { storage_location_id: key.locationId } : {}) },
    select: { lot_id: true, quantity_milli: true, lot: { select: { lot_number: true, expires_on: true } } },
    orderBy: [{ lot_id: 'asc' }],
  });
  return rows.map((row) => ({ lot_id: row.lot_id, lot_number: row.lot.lot_number, expires_on: row.lot.expires_on, quantity_milli: row.quantity_milli }));
};

/**
 * Move one lot's quantity on one shelf by `delta`. The row is the lot dimension of `accounting_stock_allocations`, so it may not go negative: a pick is
 * bounded by the rows it was chosen from, and a negative here means the lot detail and the shelf had already disagreed - which the reconciliation reports
 * rather than this function papering over.
 */
export const addLotQuantity = async (tx: Prisma.TransactionClient, key: LotStockKey & { locationId: string; lotId: string }, delta: bigint): Promise<void> => {
  const where = { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId,
    storage_location_id: key.locationId, lot_id: key.lotId };
  const id = { organization_id_book_id_item_id_branch_id_storage_location_id_lot_id: where };
  const row = await tx.accountingStockLotAllocation.findUnique({ where: id, select: { quantity_milli: true } });
  const next = (row?.quantity_milli ?? 0n) + delta;
  if (next < 0n) throw conflict('accounting.stock_lot_insufficient');
  await tx.accountingStockLotAllocation.upsert({ where: id, create: { ...where, quantity_milli: next }, update: { quantity_milli: next } });
};

/** One lot's movement on one shelf, signed: negative left that shelf, positive arrived on it. */
export type LotMovement = { itemId: string; branchId: string; locationId: string; lotId: string; quantity: bigint };

/**
 * Record what a movement did to the lots, in the movement's own order. Written in the same transaction as the balance, the layer and the shelf, so a
 * movement and its lot record cannot disagree, and a reversal reads exactly this back.
 */
export const recordLotMovements = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; movementId: string; rows: readonly LotMovement[];
}): Promise<void> => {
  if (input.rows.length === 0) return;
  await tx.accountingStockLotMovement.createMany({ data: input.rows.map((row, index) => ({
    organization_id: input.organizationId, book_id: input.bookId, movement_id: input.movementId, sequence: index + 1,
    item_id: row.itemId, branch_id: row.branchId, storage_location_id: row.locationId, lot_id: row.lotId, quantity_milli: row.quantity,
  })) });
};

/** One recorded lot movement, as the reversal reads it back. */
export type RecordedLotMovement = { item_id: string; branch_id: string; storage_location_id: string; lot_id: string; quantity_milli: bigint };

/** Every lot a movement touched, in the order it touched them. */
export const lotMovementsOf = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; movementId: string;
}): Promise<RecordedLotMovement[]> => tx.accountingStockLotMovement.findMany({
  where: { organization_id: input.organizationId, book_id: input.bookId, movement_id: input.movementId },
  select: { item_id: true, branch_id: true, storage_location_id: true, lot_id: true, quantity_milli: true },
  orderBy: [{ sequence: 'asc' }],
});
