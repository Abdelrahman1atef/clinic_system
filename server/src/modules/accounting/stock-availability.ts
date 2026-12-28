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
