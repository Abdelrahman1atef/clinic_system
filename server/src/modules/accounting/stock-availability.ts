/**
 * 079 WP-16 T102-01 (G59, FR-062, INV-02): how much of the stock a branch holds can actually be used.
 *
 * The balance answers "how much does the clinic have". A hold answers "how much of that must not be issued yet" - a delivery waiting for inspection, a
 * batch a supplier is collecting back. Available is the difference, and it is derived here, in one place, so that no path can compute it its own way and
 * drift: a screen, an issue, a count and a report all call these functions.
 *
 * What this file deliberately does not do: it does not clamp a negative answer to zero. A hold larger than the balance is drift - two facts that
 * disagree about the same stock - and zero would read as "nothing available", which is a plausible number instead of a finding. The reconciliation that
 * reports allocation drift reports this one the same way, with the rows named.
 */
import type { Prisma } from '@prisma/client';
import { notFound, validationError } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';

/** The reasons this release writes. Not a closed set: `reason_code` is a varchar so a clinic can name one this release has not thought of. */
export const HOLD_REASONS = ['inspection', 'rejected'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export const isHoldReason = (code: string): code is HoldReason => (HOLD_REASONS as readonly string[]).includes(code);

/** The four columns that identify one balance: an item, in one branch, in one book, of one clinic. */
export type StockKey = { organizationId: string; bookId: string; itemId: string; branchId: string };

export type HoldQuantity = { quantity_milli: bigint };

/** What the open holds add up to. A released hold is history, not availability, so the caller passes only the open ones. */
export const heldMilli = (holds: readonly HoldQuantity[]): bigint => holds.reduce((sum, hold) => sum + hold.quantity_milli, 0n);

/** Available = the balance minus the open holds. May be negative when the two facts disagree; see the note at the top of this file. */
export const availableMilli = (balanceMilli: bigint, holds: readonly HoldQuantity[]): bigint => balanceMilli - heldMilli(holds);

export type Availability = { balance_milli: bigint; held_milli: bigint; available_milli: bigint };

/**
 * The same derivation against one row of the database, so a reader does not have to remember which query to run.
 *
 * Two statements, and that is a fact a caller has to know: at READ COMMITTED each one takes its own snapshot, so a receipt committing between them can
 * be counted in the holds and not yet in the balance, or in the balance and not yet in the holds. The answer is a reading, not a lock - right for a
 * screen, and not the number to refuse a consumption against. A caller that must not issue stock on a stale answer takes the item's advisory lock first
 * (78002, as `receiveStock` does) and reads inside that transaction; T102-02 does exactly that.
 */
export const availabilityOf = async (tx: Prisma.TransactionClient, key: StockKey): Promise<Availability> => {
  const balance = await tx.accountingStockBalance.findUnique({
    where: { organization_id_book_id_item_id_branch_id: {
      organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId } },
    select: { quantity_milli: true },
  });
  const open = await tx.accountingStockHold.findMany({
    where: { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId, released_at: null },
    select: { quantity_milli: true },
  });
  const balanceMilli = balance?.quantity_milli ?? 0n;
  const held = heldMilli(open);
  return { balance_milli: balanceMilli, held_milli: held, available_milli: availableMilli(balanceMilli, open) };
};

/** A hold always says how much and why; nothing else about it is optional. Placing one writes the row, it does not move stock. */
export const placeHold = async (tx: Prisma.TransactionClient, key: StockKey & { locationId: string }, hold: {
  quantityMilli: bigint; reasonCode: string; actorId: string; receiptLineId?: string; note?: string;
}) => {
  // The database refuses these too. Refusing here as well is what gives the caller a field to point at instead of a 500 from a CHECK.
  if (hold.quantityMilli <= 0n) throw validationError([{ field: 'quantity_milli', key: 'accounting.hold_quantity_positive' }]);
  if (!isHoldReason(hold.reasonCode)) throw validationError([{ field: 'reason_code', key: 'accounting.hold_reason_unknown' }]);
  return tx.accountingStockHold.create({ data: {
    organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId,
    storage_location_id: key.locationId, reason_code: hold.reasonCode, quantity_milli: hold.quantityMilli,
    receipt_line_id: hold.receiptLineId ?? null, note: hold.note?.trim() || null, placed_by: hold.actorId,
  } });
};

/**
 * Release one hold: the stock does not move, it stops being held. Releasing a hold that is already released answers with the row it found, so a retry
 * after a lost response is not an error - the second call cannot make more stock available, because the first one already did.
 */
export const releaseHold = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; holdId: string; actorId: string; branchIds?: readonly string[];
}) => {
  // Scoped to the caller's branches as well as the clinic: a hold of a branch this member cannot see is not one they may release.
  const scope = { id: input.holdId, organization_id: input.organizationId,
    ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) };
  // One statement, so two releases racing cannot both read the row open and the second cannot overwrite who released it. `count === 0` then means the
  // row was already released, not that it was missing - the read below is what tells those apart.
  const updated = await tx.accountingStockHold.updateMany({ where: { ...scope, released_at: null },
    data: { released_at: new Date(), released_by: input.actorId } });
  const hold = await tx.accountingStockHold.findFirst({ where: scope });
  if (!hold) throw notFound();
  // A release changes what may be issued, so it is recorded where it happens: the route is not one the audit middleware can derive a resource from,
  // and a stock decision with no record of who made it is the thing the audit exists to prevent. A replay records nothing, because nothing changed.
  if (updated.count > 0) {
    await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_stock_hold',
      entity_id: hold.id, description: `release stock hold: ${hold.reason_code}`,
      changes: { released_at: { before: null, after: hold.released_at?.toISOString() ?? null },
        quantity_milli: { before: hold.quantity_milli.toString(), after: hold.quantity_milli.toString() } } });
  }
  return { ...hold, replayed: updated.count === 0 };
};

/**
 * Every open hold the caller may see, newest first: what a screen has to show before anyone can decide to release it.
 *
 * `branchIds` is the caller's branch access, not a filter - the same shape the balance and movement reads take - and a requested `branchId` outside it is
 * refused rather than quietly answered with nothing. A member restricted to one branch must not be able to read another's holds by leaving the filter off.
 */
export const listOpenHolds = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; branchIds?: readonly string[]; branchId?: string; skip?: number; take?: number;
}) => {
  if (input.branchId && input.branchIds && !input.branchIds.includes(input.branchId)) throw notFound('errors.branch_not_found');
  return tx.accountingStockHold.findMany({
    where: { organization_id: input.organizationId, released_at: null,
      ...(input.branchId ? { branch_id: input.branchId } : input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) },
    orderBy: [{ placed_at: 'desc' }], skip: input.skip ?? 0, take: input.take ?? 50,
    select: { id: true, item_id: true, branch_id: true, storage_location_id: true, reason_code: true, quantity_milli: true,
      receipt_line_id: true, note: true, placed_by: true, placed_at: true },
  });
};
