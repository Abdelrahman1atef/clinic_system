import type { Prisma } from '@prisma/client';
import { notFound } from '../../shared/errors';

/**
 * 079 WP-16 T137-01 (#1232, G59, FR-062/FR-063/FR-064, INV-11): where one lot is, and what happened to it, across every branch it reached.
 *
 * This is a read. It creates no recall, records no stage, and writes nothing - the recall itself is blocked on a decision that is not ours (which items are
 * recallable, which OD-39 left unanswered), so what ships here is the trace a recall will need and nothing that pretends the recall exists.
 *
 * The reconciliation it offers is one identity, asserted per branch and in total:
 *
 *     on hand  =  received into this branch  +  every signed lot movement in this branch
 *
 * `on hand` is read from the lot detail under each shelf, `received` from the receipt lines that named this lot, and the signed movements from the movement
 * record - three different tables that were written by three different paths, which is why the identity is worth asserting rather than assuming: a shelf that
 * was written without its lot, or a movement whose lot rows were dropped, breaks it and says so instead of quietly reporting a smaller number.
 *
 * It answers where a batch is and how much of it, not who received it and not which patient it went to - the procedure-to-patient follow-up §14.7 restricts
 * to authorised clinical personnel is not this read, and nothing here should be read as covering it.
 *
 * The scope is the caller's branches, applied to every read rather than to the result: a member restricted to one branch sees that branch's receipts,
 * movements, shelves and holds, and the aggregates are built from what was permitted. Filtering rows after aggregating would answer with a whole-clinic total
 * the caller is not allowed to know, which is a different thing from a scoped answer.
 *
 * A hold is the one thing here that is not per lot, and the answer says so rather than inventing one: a hold is placed on a shelf with a quantity and carries a
 * batch only when it came from a receipt line, which is the only path that places holds today. So each shelf reports the holds on it in total (`shelf_holds`)
 * and the part of that attributable to this batch (`lot_holds`), and the difference is other stock on the same shelf.
 */

export type LotTraceShelf = {
  storage_location_id: string;
  code: string;
  name: string;
  quantity_milli: string;
  shelf_holds_milli: string;
  lot_holds_milli: string;
};

export type LotTraceMovement = {
  movement_id: string;
  movement_kind: string;
  effective_day: string;
  quantity_milli: string;
  storage_location_id: string;
  target_branch_id: string | null;
  reverses_movement_id: string | null;
};

export type LotTraceBranch = {
  branch_id: string;
  branch_name: string;
  received_milli: string;
  moved_milli: string;
  on_hand_milli: string;
  held_milli: string;
  by_kind: Array<{ movement_kind: string; moved_milli: string }>;
  shelves: LotTraceShelf[];
  movements: LotTraceMovement[];
  /** `on hand = received + moved`, computed here so a caller does not have to trust that the three reads agree. */
  reconciles: boolean;
};

export type LotTrace = {
  lot: { id: string; lot_number: string; expires_on: string | null; item_id: string; item_sku: string; item_name: string;
    tracks_lots: boolean; min_shelf_life_days: number | null };
  branches: LotTraceBranch[];
  totals: { received_milli: string; moved_milli: string; on_hand_milli: string; held_milli: string; reconciles: boolean };
};

const dayOf = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null);

/**
 * Trace one lot. Scoped by organisation in every read, so a lot id from another clinic is not found rather than answered with an empty trace - the difference
 * matters, because "no rows" and "not yours" are different answers and only one of them is true.
 */
export const traceStockLot = async (tx: Prisma.TransactionClient, input: {
  organizationId: string; lotId: string; branchIds?: readonly string[];
}): Promise<LotTrace> => {
  // The permitted branches, applied to each read below. `undefined` means whole-clinic access, which is what a job or a tool has.
  const inScope = input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {};
  const lot = await tx.accountingStockLot.findFirst({ where: { id: input.lotId, organization_id: input.organizationId },
    select: { id: true, book_id: true, item_id: true, lot_number: true, expires_on: true } });
  if (!lot) throw notFound('accounting.stock_lot_not_found');

  const item = await tx.accountingStockItem.findFirst({ where: { id: lot.item_id, organization_id: input.organizationId, book_id: lot.book_id },
    select: { id: true, sku: true, name: true, catalog_item: { select: { tracks_lots: true, min_shelf_life_days: true } } } });

  // What arrived: the receipt lines that named this batch, with the branch of the receipt they belong to.
  const receiptLines = await tx.accountingStockReceiptLine.findMany({ where: { organization_id: input.organizationId, book_id: lot.book_id,
    item_id: lot.item_id, lot_id: lot.id, receipt: input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {} },
  select: { quantity_milli: true, receipt: { select: { branch_id: true } } } });
  // What moved: the signed, per-shelf, per-lot record the movement path writes, with the movement that wrote it.
  const lotRows = await tx.accountingStockLotMovement.findMany({ where: { organization_id: input.organizationId, book_id: lot.book_id,
    item_id: lot.item_id, lot_id: lot.id, ...inScope }, select: { branch_id: true, storage_location_id: true, quantity_milli: true,
    movement: { select: { id: true, movement_kind: true, effective_day: true, target_branch_id: true, reverses_movement_id: true } } },
  // Ordered by the day the movement says it happened, then by when the movement was written, then by its own sequence: two movements can share an effective
  // day (a loss and the reversal that undid it both carry the original's day), so the day alone is not an order and the record's own creation order is.
  orderBy: [{ movement: { effective_day: 'asc' } }, { movement: { created_at: 'asc' } }, { sequence: 'asc' }] });
  // Where it is now: the lot detail under each shelf, which is the current state rather than a running total of the two above.
  const allocations = await tx.accountingStockLotAllocation.findMany({ where: { organization_id: input.organizationId, book_id: lot.book_id,
    item_id: lot.item_id, lot_id: lot.id, ...inScope }, select: { branch_id: true, storage_location_id: true, quantity_milli: true,
    allocation: { select: { location: { select: { code: true, name: true } } } } } });
  // What is blocked: holds are placed on a shelf, so the batch is named only through the receipt line the hold came from.
  const holds = await tx.accountingStockHold.findMany({ where: { organization_id: input.organizationId, book_id: lot.book_id,
    item_id: lot.item_id, released_at: null, ...inScope }, select: { branch_id: true, storage_location_id: true, quantity_milli: true,
    receipt_line: { select: { lot_id: true } } } });

  const branchIds = [...new Set([...receiptLines.map((line) => line.receipt.branch_id), ...lotRows.map((row) => row.branch_id),
    ...allocations.map((row) => row.branch_id), ...holds.map((row) => row.branch_id)])];
  const branches = branchIds.length === 0 ? [] : await tx.branch.findMany({ where: { organization_id: input.organizationId,
    id: { in: branchIds } }, select: { id: true, name: true } });
  const branchName = new Map(branches.map((branch) => [branch.id, branch.name]));

  const traced: LotTraceBranch[] = branchIds.map((branchId) => {
    const received = receiptLines.filter((line) => line.receipt.branch_id === branchId)
      .reduce((sum, line) => sum + line.quantity_milli, 0n);
    const rows = lotRows.filter((row) => row.branch_id === branchId);
    const moved = rows.reduce((sum, row) => sum + row.quantity_milli, 0n);
    const onHand = allocations.filter((row) => row.branch_id === branchId).reduce((sum, row) => sum + row.quantity_milli, 0n);
    const branchHolds = holds.filter((hold) => hold.branch_id === branchId);
    const lotHolds = branchHolds.filter((hold) => hold.receipt_line?.lot_id === lot.id);
    // The kind is kept beside the sign rather than turned into a field per kind: the movement record is the authority on what a kind means, and a trace that
    // invented `transferred_out` as "negative transfers" would be a second definition that could drift from it.
    const kinds = new Map<string, bigint>();
    for (const row of rows) kinds.set(row.movement.movement_kind, (kinds.get(row.movement.movement_kind) ?? 0n) + row.quantity_milli);
    return {
      branch_id: branchId,
      branch_name: branchName.get(branchId) ?? '',
      received_milli: received.toString(),
      moved_milli: moved.toString(),
      on_hand_milli: onHand.toString(),
      held_milli: lotHolds.reduce((sum, hold) => sum + hold.quantity_milli, 0n).toString(),
      by_kind: [...kinds.entries()].map(([movement_kind, movedMilli]) => ({ movement_kind, moved_milli: movedMilli.toString() })),
      shelves: allocations.filter((row) => row.branch_id === branchId).map((row) => ({
        storage_location_id: row.storage_location_id,
        code: row.allocation.location.code,
        name: row.allocation.location.name,
        quantity_milli: row.quantity_milli.toString(),
        shelf_holds_milli: branchHolds.filter((hold) => hold.storage_location_id === row.storage_location_id)
          .reduce((sum, hold) => sum + hold.quantity_milli, 0n).toString(),
        lot_holds_milli: lotHolds.filter((hold) => hold.storage_location_id === row.storage_location_id)
          .reduce((sum, hold) => sum + hold.quantity_milli, 0n).toString(),
      })),
      movements: rows.map((row) => ({
        movement_id: row.movement.id,
        movement_kind: row.movement.movement_kind,
        effective_day: dayOf(row.movement.effective_day) ?? '',
        quantity_milli: row.quantity_milli.toString(),
        storage_location_id: row.storage_location_id,
        target_branch_id: row.movement.target_branch_id,
        reverses_movement_id: row.movement.reverses_movement_id,
      })),
      reconciles: onHand === received + moved,
    };
  });

  const total = traced.reduce((sum, branch) => ({
    received: sum.received + BigInt(branch.received_milli),
    moved: sum.moved + BigInt(branch.moved_milli),
    onHand: sum.onHand + BigInt(branch.on_hand_milli),
    held: sum.held + BigInt(branch.held_milli),
  }), { received: 0n, moved: 0n, onHand: 0n, held: 0n });

  return {
    lot: { id: lot.id, lot_number: lot.lot_number, expires_on: dayOf(lot.expires_on), item_id: lot.item_id,
      item_sku: item?.sku ?? '', item_name: item?.name ?? '', tracks_lots: item?.catalog_item?.tracks_lots ?? false,
      min_shelf_life_days: item?.catalog_item?.min_shelf_life_days ?? null },
    branches: traced,
    // Every branch has to reconcile on its own before the total does. Summing first and comparing once would let a surplus in one branch cancel a shortfall in
    // another into a confident, wrong "reconciles" - which is the failure mode this whole read exists to avoid.
    totals: { received_milli: total.received.toString(), moved_milli: total.moved.toString(), on_hand_milli: total.onHand.toString(),
      held_milli: total.held.toString(), reconciles: traced.every((branch) => branch.reconciles) },
  };
};
