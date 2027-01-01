/**
 * 079 WP-16 T103-01 (G59, FR-062, FR-064, INV-04): which lots a movement takes, where they sit, and what the movement records about them.
 *
 * Four things live here and nowhere else, because a screen, a movement and a reversal that each answered them their own way are how the same stock ends up
 * described two different ways:
 *
 * 1. **FEFO** - first expired, first out - is the order a movement takes lots in. It is a *physical* selection: which batch leaves the shelf. It is
 *    deliberately independent of the cost method, which is FIFO or moving average over `accounting_stock_layers` (INV-04 asks for exactly that). A lot is
 *    not a cost layer: the layer carries the money and is keyed on the receipt line, the lot carries the batch and is keyed on the supplier's number.
 *    Consuming an old lot and costing it from a newer layer is a real state, and the two readings have to be able to disagree.
 *
 * 1b. **Expiry** - a consumption may not be the way expired stock leaves the shelf. Stock that has expired is a loss to write off or a return to send back,
 *    not something a clinic uses on a patient, so the refusal names the lots that would have had to be used, with their numbers and their dates. A transfer,
 *    a return and a loss still move expired stock: it has to be able to leave the building.
 *
 * 2. **The shelf detail** - `accounting_stock_lot_allocations` - is the lot dimension of a shelf allocation. It may not exceed the allocation it sits under
 *    and may not go negative, and the difference between the two is stock with no lot behind it: what predates lots, which is untracked and issuable.
 *
 * 3. **The record** - `accounting_stock_lot_movements` - is what a movement did to the lots, signed and per shelf, so a reversal can put back the exact
 *    batch it took rather than a quantity with no lot behind it.
 */
import type { Prisma } from '@prisma/client';
import { AppError, conflict } from '../../shared/errors';

/** One lot's quantity on one shelf (or across a branch, when the caller asks for no shelf). */
export type LotQuantity = { lot_id: string; lot_number: string; expires_on: Date | null; quantity_milli: bigint };

/** The four columns that identify a lot's stock in one book. */
export type LotStockKey = { organizationId: string; bookId: string; itemId: string; branchId: string };

const dayOf = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * Expired once the clinic's own day is past the expiry: a lot that expires today may still be used today. The day comes from the book's timezone, not from
 * UTC, so the answer changes at the clinic's midnight rather than at a server's.
 */
export const isExpiredLot = (lot: { expires_on: Date | null }, clinicDay: string): boolean =>
  lot.expires_on !== null && dayOf(lot.expires_on) < clinicDay;

/** How much of this stock is expired: the figure a screen shows beside availability, and the one a refusal is about. */
export const expiredMilli = (lots: readonly LotQuantity[], clinicDay: string): bigint =>
  lots.reduce((sum, lot) => sum + (isExpiredLot(lot, clinicDay) ? lot.quantity_milli : 0n), 0n);

/** How much of this stock a lot accounts for at all. The difference from the balance is the grandfathered, untracked quantity. */
export const lotDetailMilli = (lots: readonly LotQuantity[]): bigint => lots.reduce((sum, lot) => sum + lot.quantity_milli, 0n);

/**
 * The order a selection takes lots in: the soonest expiry first, a lot with no expiry after every dated one, and the number then the id to break a tie - so
 * the same shelf answers the same order twice, which is what makes a case about it possible at all.
 */
export const fefoOrder = (lots: readonly LotQuantity[], options: { clinicDay: string; includeExpired?: boolean }): LotQuantity[] =>
  lots
    .filter((lot) => lot.quantity_milli > 0n && (options.includeExpired === true || !isExpiredLot(lot, options.clinicDay)))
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
export const pickLots = (lots: readonly LotQuantity[], quantity: bigint, options: { clinicDay: string; includeExpired?: boolean }): LotPick[] => {
  const picks: LotPick[] = [];
  let remaining = quantity;
  for (const lot of fefoOrder(lots, options)) {
    if (remaining <= 0n) break;
    const take = remaining < lot.quantity_milli ? remaining : lot.quantity_milli;
    picks.push({ lot_id: lot.lot_id, quantity_milli: take });
    remaining -= take;
  }
  return picks;
};

/** What an expired-stock refusal carries: the arithmetic, and the lots it is about, named so a person can find them on the shelf. */
export type ExpiredRefusal = {
  requested_milli: string;
  issuable_milli: string;
  expired_milli: string;
  lots: Array<{ lot_id: string; lot_number: string; expires_on: string | null; quantity_milli: string }>;
};

/**
 * The refusal a consumption earns when the only way to satisfy it is to use expired stock.
 *
 * It speaks only when there is expired stock on the shelf in the first place: a shelf that is merely short is `storage_location_insufficient` and has been
 * since allocations existed, and turning that into an expiry message would send a clerk looking for a batch that is not the problem. The same silence covers
 * every item without lots, which is why untracked stock and grandfathered stock cannot reach this refusal at all.
 *
 * `untrackedMilli` is passed rather than derived because the shelf's allocation and its lot detail are two different rows: the difference between them is
 * stock that predates lots, and it is issuable - that is the decision the clinic made when it kept legacy stock working.
 */
export const assertExpiryEligible = (input: {
  requestedMilli: bigint;
  lots: readonly LotQuantity[];
  untrackedMilli: bigint;
  clinicDay: string;
}): void => {
  const expired = expiredMilli(input.lots, input.clinicDay);
  if (expired === 0n) return;
  const issuable = lotDetailMilli(input.lots) - expired + (input.untrackedMilli > 0n ? input.untrackedMilli : 0n);
  if (input.requestedMilli <= issuable) return;
  const refusal: ExpiredRefusal = {
    requested_milli: input.requestedMilli.toString(),
    issuable_milli: issuable.toString(),
    expired_milli: expired.toString(),
    lots: input.lots
      .filter((lot) => isExpiredLot(lot, input.clinicDay) && lot.quantity_milli > 0n)
      .map((lot) => ({ lot_id: lot.lot_id, lot_number: lot.lot_number,
        expires_on: lot.expires_on ? dayOf(lot.expires_on) : null, quantity_milli: lot.quantity_milli.toString() })),
  };
  throw new AppError(409, 'accounting.lot_expired', refusal);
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

/**
 * The lot a receipt line is an instance of: found by its number, or created.
 *
 * The identity is the organization, the book, the item and the lot number - a branch is not part of it, because a supplier's batch is the same batch whichever
 * shelf it lands on. A lot number identifies a batch, so the same number arriving twice is the same lot and not a second one; what this will not do is accept
 * the same number with a different expiry, because that is either a mis-typed date or a different batch wearing an old number, and both are worth stopping
 * for when a recall reads this date.
 */
export const resolveLot = async (tx: Prisma.TransactionClient,
  key: { organizationId: string; bookId: string; itemId: string; lotNumber: string; expiresOn: Date }): Promise<{ id: string }> => {
  const where = { organization_id_book_id_item_id_lot_number: { organization_id: key.organizationId, book_id: key.bookId,
    item_id: key.itemId, lot_number: key.lotNumber } };
  const existing = await tx.accountingStockLot.findUnique({ where, select: { id: true, expires_on: true } });
  if (existing) {
    const held = existing.expires_on ? dayOf(existing.expires_on) : null;
    if (held !== dayOf(key.expiresOn)) throw conflict('accounting.lot_expiry_conflict');
    return { id: existing.id };
  }
  return tx.accountingStockLot.create({ data: { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId,
    lot_number: key.lotNumber, expires_on: key.expiresOn }, select: { id: true } });
};

/** Which of these items the clinic tracks by lot, read from the catalogue row each book item is an instance of. */
export const trackedItemIds = async (tx: Prisma.TransactionClient, organizationId: string,
  items: ReadonlyArray<{ id: string; catalog_item_id: string | null }>): Promise<Set<string>> => {
  const catalogueIds = items.map((item) => item.catalog_item_id).filter((id): id is string => Boolean(id));
  if (catalogueIds.length === 0) return new Set();
  const rows = await tx.catalogItem.findMany({ where: { organization_id: organizationId, id: { in: catalogueIds } },
    select: { id: true, tracks_lots: true } });
  const tracked = new Set(rows.filter((row) => row.tracks_lots).map((row) => row.id));
  return new Set(items.filter((item) => item.catalog_item_id && tracked.has(item.catalog_item_id)).map((item) => item.id));
};
