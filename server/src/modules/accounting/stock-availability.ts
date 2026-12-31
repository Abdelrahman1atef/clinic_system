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
import { AppError, conflict, notFound, validationError } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';

/** The reasons this release writes. Not a closed set: `reason_code` is a varchar so a clinic can name one this release has not thought of. */
export const HOLD_REASONS = ['inspection', 'rejected'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export const isHoldReason = (code: string): code is HoldReason => (HOLD_REASONS as readonly string[]).includes(code);

/** The four columns that identify one balance: an item, in one branch, in one book, of one clinic. */
export type StockKey = { organizationId: string; bookId: string; itemId: string; branchId: string };

export type HoldQuantity = { quantity_milli: bigint };

/**
 * What makes a hold open, in one expression. Four queries ask the question - the balance read, `availabilityOf`, the reconciliation and the list a screen
 * shows - and a hold that is open for one of them and closed for another is exactly the drift this file exists to prevent, so none of them spells the
 * predicate out again.
 */
export const OPEN_HOLD = { released_at: null } as const;

/** What the open holds add up to. A released hold is history, not availability, so the caller passes only the open ones. */
export const heldMilli = (holds: readonly HoldQuantity[]): bigint => holds.reduce((sum, hold) => sum + hold.quantity_milli, 0n);

/**
 * The one subtraction. `availableFromHeld` takes a held quantity already summed, for a caller that grouped the holds instead of reading the rows
 * (`listStockBalances` does, because a screen reads many balances in one go); `availableMilli` takes the rows. Both are this function, so the number a
 * screen prints and the number a movement is refused on cannot be worked out two different ways.
 */
export const availableFromHeld = (balanceMilli: bigint, heldMilliTotal: bigint): bigint => balanceMilli - heldMilliTotal;

/** Available = the balance minus the open holds. May be negative when the two facts disagree; see the note at the top of this file. */
export const availableMilli = (balanceMilli: bigint, holds: readonly HoldQuantity[]): bigint => availableFromHeld(balanceMilli, heldMilli(holds));

export type Availability = { balance_milli: bigint; held_milli: bigint; available_milli: bigint };

/** One open hold, as a refusal names it: which shelf is holding how much, and why. */
export type OpenHold = { id: string; storage_location_id: string; reason_code: string; quantity_milli: bigint };

/** One balance's open holds, oldest first, so the same balance answers a refusal with the same rows in the same order. */
export const openHoldsOf = async (tx: Prisma.TransactionClient, key: StockKey): Promise<OpenHold[]> =>
  tx.accountingStockHold.findMany({
    where: { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId, ...OPEN_HOLD },
    select: { id: true, storage_location_id: true, reason_code: true, quantity_milli: true },
    orderBy: [{ placed_at: 'asc' }, { id: 'asc' }],
  });

/** What a held-stock refusal carries: the arithmetic a caller can show, and the rows behind it. Quantities are strings because BigInt does not survive JSON. */
export type HeldRefusal = {
  requested_milli: string; available_milli: string; held_milli: string;
  holds: Array<{ id: string; storage_location_id: string; reason_code: string; quantity_milli: string }>;
};

/**
 * 079 WP-16 T102-02 (G59, FR-063, INV-03): the refusal a held balance earns, and the rows it names.
 *
 * The guard owns both answers, so no caller can get the wrong one by asking in a different order. A quantity beyond the balance is not a hold's doing -
 * the stock is not in the building - and answers `stock_insufficient`. Only a quantity the clinic does hold, that a hold has claimed, answers `stock_held`,
 * with the rows that claimed it. The second one is not "not enough stock": a clerk told that goes looking for stock that is already on the shelf,
 * waiting for somebody to look at it, which is the defect this task exists to prevent.
 *
 * **What a hold is against: the item at the branch, not the shelf.** The balance is the authority for how much the clinic holds and it is keyed on
 * (organization, book, item, branch); a hold is the second fact that says how much of *that* is not available, so availability is a property of the
 * balance - `available = balance - open holds`, the sentence the hold table was introduced with (master §14.2, and the model's own doc comment). The
 * shelf a hold names is where the stock physically sits, which is why a release names it and why the allocation under it has to hold the quantity; it is
 * not a second availability domain, and enforcing per shelf would let a caller reach the same held stock by naming a different shelf.
 *
 * The threshold is the same `availableMilli` the balance read and `availabilityOf` answer with, so a caller that read `available_milli` and then asks for
 * exactly that much succeeds, and one milli more is refused. A refusal here is neither clamped nor rounded - it names the rows.
 *
 * `write_down` is not this check's business and the movement path does not call it for one: a write-down changes value and not quantity, so it can neither
 * make held stock available nor be the way around a hold.
 */
export const assertAvailable = (input: { requestedMilli: bigint; balanceMilli: bigint; holds: readonly OpenHold[] }): void => {
  const available = availableMilli(input.balanceMilli, input.holds);
  if (input.requestedMilli <= available) return;
  if (input.requestedMilli > input.balanceMilli) throw conflict('accounting.stock_insufficient');
  const held = heldMilli(input.holds);
  const refusal: HeldRefusal = {
    requested_milli: input.requestedMilli.toString(),
    available_milli: available.toString(),
    held_milli: held.toString(),
    holds: input.holds.map((hold) => ({ id: hold.id, storage_location_id: hold.storage_location_id,
      reason_code: hold.reason_code, quantity_milli: hold.quantity_milli.toString() })),
  };
  throw new AppError(409, 'accounting.stock_held', refusal);
};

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
  const open = await openHoldsOf(tx, key);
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
  const updated = await tx.accountingStockHold.updateMany({ where: { ...scope, ...OPEN_HOLD },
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
    where: { organization_id: input.organizationId, ...OPEN_HOLD,
      ...(input.branchId ? { branch_id: input.branchId } : input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) },
    orderBy: [{ placed_at: 'desc' }], skip: input.skip ?? 0, take: input.take ?? 50,
    select: { id: true, item_id: true, branch_id: true, storage_location_id: true, reason_code: true, quantity_milli: true,
      receipt_line_id: true, note: true, placed_by: true, placed_at: true },
  });
};
