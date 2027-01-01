import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { captureAccountingSource } from './accounting.service';
import { allocate, locationsOf, stockBook } from './costs.service';
import { addLotQuantity, lotMovementsOf, recordLotMovements, type LotMovement } from './stock-lots';

/**
 * 079 (#927 follow-up, owner request 2026-12-27): undoing a movement that was a mistake.
 *
 * There was no way to correct one. A movement is append-only - no update, no delete, no reversal - so a consumption
 * entered against the wrong item could only be papered over with a second movement of a different kind, and the record
 * kept the mistake as if it were true. This writes the compensating movement: same lines, same cost, pointing at the one
 * it reverses. The original is never touched.
 *
 * **What it does per book.** On a FIFO book the balance must equal the sum of its layers or nothing can be issued from
 * it afterwards (`stock_layer_reconciliation_required`), so the reversal restores the exact layers the original took
 * from, by the amounts its own lines recorded (`layer_id`, `quantity_milli`, `value_minor`). On a moving-average book
 * there are no layers and the balance is the whole state, so the line value goes back to it. Neither path re-prices
 * anything: the reversal is worth what the original was worth, not what the item costs today.
 *
 * **What it refuses.** A `return` moves supplier credit and reversing it needs a financial document, not a stock row; a
 * reversal cannot itself be reversed (the way back is another movement, with its own reason); a movement can be reversed
 * once (the unique index says so, not just this check); and a transfer whose stock has since been issued cannot be
 * reversed, because the branch it would come back from no longer holds it.
 *
 * **What it does not cover: a receipt.** A receipt is not a movement and its cost sits in a layer that only a receipt can
 * create (`receipt_line_id` is NOT NULL). Reversing one is a supplier return, which already exists, or a loss correction.
 * Inventing a second way to write a layer here would be the thing that makes the valuation wrong.
 */
export interface ReversalInput {
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  movementId: string;
  reason: string;
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function reverseStockMovement(tx: Prisma.TransactionClient, input: ReversalInput) {
  const book = await stockBook(tx, input.organizationId);
  const original = await tx.accountingStockMovement.findFirst({
    where: { id: input.movementId, organization_id: input.organizationId, book_id: book.id },
    include: { lines: { orderBy: { line_number: 'asc' } } },
  });
  if (!original) throw notFound('accounting.stock_movement_not_found');
  if (original.movement_kind === 'return') throw conflict('accounting.stock_return_not_reversible');
  if (original.movement_kind === 'reversal' || original.reverses_movement_id) throw conflict('accounting.stock_reversal_not_reversible');

  const reason = input.reason.trim();
  if (!reason) throw conflict('errors.validation_error');
  const requestHash = hash({ movement_id: original.id, reason });
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78007, hashtext(${`${input.organizationId}:stock-reversal:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const replay = await tx.accountingStockMovement.findFirst({
    where: { organization_id: input.organizationId, book_id: book.id, idempotency_key: input.idempotencyKey }, include: { lines: true },
  });
  if (replay) {
    if (replay.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...replay, total_minor: replay.lines.reduce((sum, line) => sum + line.value_minor, 0n).toString(), replayed: true };
  }
  const already = await tx.accountingStockMovement.findFirst({
    where: { organization_id: input.organizationId, book_id: book.id, reverses_movement_id: original.id }, select: { id: true },
  });
  if (already) throw conflict('accounting.stock_already_reversed');

  const isTransfer = original.movement_kind === 'transfer';
  const isWriteDown = original.movement_kind === 'write_down';
  if (isTransfer && !original.target_branch_id) throw conflict('accounting.stock_transfer_target_invalid');
  // Where the stock is now, and where it goes back to. For anything but a transfer both are the same branch.
  const holdingBranchId = isTransfer ? original.target_branch_id! : original.branch_id;
  const returningBranchId = original.branch_id;

  // 079 WP-16 T103-01: a reversal puts back the lots the movement took, from the record that movement wrote. A movement written before that record existed
  // has none to put back, and putting the quantity back without its batch would turn tracked stock into untracked stock - on a loss, which is how expired
  // stock leaves the building, it would put expired stock back where nothing can see that it is expired. So the whole reversal is refused, here, before a
  // single row moves: half a reversal is worse than none.
  const originalLotRows = await lotMovementsOf(tx, { organizationId: input.organizationId, bookId: book.id, movementId: original.id });
  if (!isWriteDown) {
    for (const line of original.lines) {
      if (originalLotRows.some((row) => row.item_id === line.item_id)) continue;
      const detail = await tx.accountingStockLotAllocation.count({ where: { organization_id: input.organizationId, book_id: book.id,
        item_id: line.item_id, branch_id: returningBranchId } });
      if (detail > 0) throw conflict('accounting.stock_lot_restore_unavailable');
    }
  }

  // One shelf lookup per branch for the whole reversal, the way a receipt or a movement does it (#863): the reversal
  // names no shelf, so each branch answers with its default and there is no second query per line.
  const locations = new Map<string, (id?: string) => string>();
  for (const branchId of [...new Set([holdingBranchId, returningBranchId])].sort()) {
    await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78006, hashtext(${`${input.organizationId}:${book.id}:${branchId}`}))) SELECT true AS locked FROM held`;
    locations.set(branchId, await locationsOf(tx, input.organizationId, branchId, [undefined]));
  }

  // Two writers can both pass the check above; the unique index is what actually stops the second. That refusal is the
  // same conflict the check raises, not a 500.
  const movement = await tx.accountingStockMovement.create({ data: {
    organization_id: input.organizationId, book_id: book.id, branch_id: holdingBranchId,
    target_branch_id: isTransfer ? returningBranchId : null, supplier_bill_id: null,
    movement_kind: 'reversal', reason, effective_day: original.effective_day, actor_id: input.actorId,
    idempotency_key: input.idempotencyKey, request_hash: requestHash, reverses_movement_id: original.id,
  } }).catch((error: unknown) => {
    // Two unique rules are in play on this insert, so the constraint is what says which one was broken: the reversal
    // index means the movement is already reversed, the idempotency key means this request key was used for another one.
    if ((error as { code?: string }).code === 'P2002') {
      const target = (error as { meta?: { target?: unknown } }).meta?.target;
      const named = Array.isArray(target) ? target.join(',') : String(target ?? '');
      if (named.includes('reverses_movement_id') || named.includes('reversed_once')) throw conflict('accounting.stock_already_reversed');
      if (named.includes('idempotency_key')) throw conflict('accounting.idempotency_conflict');
    }
    throw error;
  });

  const holdingLocation = locations.get(holdingBranchId)!();
  const returningLocation = locations.get(returningBranchId)!();
  const persistentLines: Array<{ organization_id: string; book_id: string; movement_id: string; item_id: string; layer_id: string | null;
    line_number: number; quantity_milli: bigint; value_minor: bigint }> = [];
  const postingLines: Array<{ item_id: string; quantity_milli: string; value_minor: string }> = [];
  // 079 WP-16 T103-01: what this reversal did to the lots - the negation of the record it is undoing - written with it so the pair reads as one story.
  const reversalLotRows: LotMovement[] = [];

  for (const line of original.lines) {
    const quantity = line.quantity_milli;
    const value = line.value_minor;
    const quantityBack = isWriteDown ? 0n : quantity;
    const holdingKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId, book_id: book.id,
      item_id: line.item_id, branch_id: holdingBranchId } };
    const holding = await tx.accountingStockBalance.findUnique({ where: holdingKey });
    const returningKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId, book_id: book.id,
      item_id: line.item_id, branch_id: returningBranchId } };

    if (isTransfer) {
      // The stock has to still be where the transfer put it, or there is nothing to send back.
      if (!holding || holding.quantity_milli < quantity) throw conflict('accounting.stock_insufficient');
      await tx.accountingStockBalance.update({ where: holdingKey, data: {
        quantity_milli: holding.quantity_milli - quantity, value_minor: holding.value_minor - value } });
    }
    const returning = await tx.accountingStockBalance.findUnique({ where: returningKey });
    await tx.accountingStockBalance.upsert({ where: returningKey,
      create: { organization_id: input.organizationId, book_id: book.id, item_id: line.item_id, branch_id: returningBranchId,
        quantity_milli: quantityBack, value_minor: value },
      update: { quantity_milli: (returning?.quantity_milli ?? 0n) + quantityBack, value_minor: (returning?.value_minor ?? 0n) + value } });

    if (book.stock_method === 'fifo' && line.layer_id) {
      const layerKey = { organization_id_book_id_id: { organization_id: input.organizationId, book_id: book.id, id: line.layer_id } };
      const layer = await tx.accountingStockLayer.findUnique({ where: layerKey });
      if (!layer) throw conflict('accounting.stock_layer_reconciliation_required');
      const restored = layer.remaining_quantity_milli + quantityBack;
      // The layer's own CHECK is the ceiling: a reversal may not restore more than the receipt put in.
      if (restored > layer.original_quantity_milli) throw conflict('accounting.stock_layer_reconciliation_required');
      await tx.accountingStockLayer.update({ where: layerKey, data: {
        remaining_quantity_milli: restored, remaining_value_minor: layer.remaining_value_minor + value } });
      if (isTransfer) {
        // A transfer created a layer on the branch that received it; sending the stock back takes it out again.
        const holdingLayerKey = { organization_id_book_id_receipt_line_id_branch_id: { organization_id: input.organizationId,
          book_id: book.id, receipt_line_id: layer.receipt_line_id, branch_id: holdingBranchId } };
        const holdingLayer = await tx.accountingStockLayer.findUnique({ where: holdingLayerKey });
        if (!holdingLayer || holdingLayer.remaining_quantity_milli < quantity) throw conflict('accounting.stock_layer_reconciliation_required');
        await tx.accountingStockLayer.update({ where: holdingLayerKey, data: {
          remaining_quantity_milli: holdingLayer.remaining_quantity_milli - quantity,
          remaining_value_minor: holdingLayer.remaining_value_minor - value,
          original_quantity_milli: holdingLayer.original_quantity_milli - quantity,
          original_value_minor: holdingLayer.original_value_minor - value } });
      }
    }

    // 079 WP-16 T103-01: the shelves this movement's lots moved on, when it recorded any. Putting the quantity back on the branch's default shelf while the
    // lot detail goes back to the shelf it left would leave the lot detail above the allocation it belongs under - the invariant the reconciliation reports,
    // manufactured by the reversal itself. A movement with no lot record keeps the default-shelf behaviour it had.
    const recorded = originalLotRows.filter((row) => row.item_id === line.item_id);
    const holdingShelf = recorded.find((row) => row.branch_id === holdingBranchId)?.storage_location_id ?? holdingLocation;
    const returningShelf = recorded.find((row) => row.branch_id === returningBranchId)?.storage_location_id ?? returningLocation;

    if (isTransfer) await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: line.item_id,
      branchId: holdingBranchId, locationId: holdingShelf }, -quantity);
    if (quantityBack > 0n) await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: line.item_id,
      branchId: returningBranchId, locationId: returningShelf }, quantityBack);

    persistentLines.push({ organization_id: input.organizationId, book_id: book.id, movement_id: movement.id, item_id: line.item_id,
      layer_id: line.layer_id, line_number: persistentLines.length + 1, quantity_milli: quantity, value_minor: value });
    postingLines.push({ item_id: line.item_id, quantity_milli: quantity.toString(), value_minor: value.toString() });
  }

  // 079 WP-16 T103-01: the lots come back once per **movement**, not once per cost line. Under FIFO an issue that crosses two layers is two movement lines and
  // one set of lot rows, so restoring inside the line loop put the same batch back twice while the shelf came back once - lot detail above its allocation, and
  // a duplicated record. Each row goes back to the shelf it names, because one item's quantity can have left from more than one shelf across a movement.
  for (const row of originalLotRows) {
    await addLotQuantity(tx, { organizationId: input.organizationId, bookId: book.id, itemId: row.item_id, branchId: row.branch_id,
      locationId: row.storage_location_id, lotId: row.lot_id }, -row.quantity_milli);
    reversalLotRows.push({ itemId: row.item_id, branchId: row.branch_id, locationId: row.storage_location_id, lotId: row.lot_id,
      quantity: -row.quantity_milli });
  }
  await tx.accountingStockMovementLine.createMany({ data: persistentLines });
  await recordLotMovements(tx, { organizationId: input.organizationId, bookId: book.id, movementId: movement.id, rows: reversalLotRows });
  const total = postingLines.reduce((sum, line) => sum + BigInt(line.value_minor), 0n);
  if (book.activated_at) {
    const payload = { movement_id: movement.id, branch_id: holdingBranchId, destination_branch_id: isTransfer ? returningBranchId : null,
      supplier_bill_id: null, supplier_credit_minor: '0', supplier_tax_minor: '0', movement_kind: 'reversal', total_minor: total.toString(),
      reverses_movement_id: original.id, lines: postingLines };
    const predecessor = await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      source_kind: { in: ['supplier_receipt', 'supplier_bill', 'stock_movement'] } }, orderBy: [{ captured_at: 'desc' }, { id: 'desc' }] });
    await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'stock_movement',
      source_id: movement.id, event_kind: 'movement', source_version: 1, predecessor_id: predecessor?.id ?? null,
      effective_day: original.effective_day, payload, payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create',
    entity_type: 'accounting_stock_movement', entity_id: movement.id, description: `reverse stock movement: ${reason}`,
    changes: { reverses_movement_id: { before: null, after: original.id }, total_minor: { before: null, after: total.toString() } } });

  return { ...movement, total_minor: total.toString(),
    lines: persistentLines.map((line) => ({ ...line, quantity_milli: line.quantity_milli.toString(), value_minor: line.value_minor.toString() })),
    replayed: false };
}
