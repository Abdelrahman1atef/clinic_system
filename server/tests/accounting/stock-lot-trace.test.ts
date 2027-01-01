import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization, setContextBranchAccess } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, recordStockMovement, setStockItemLotTracking } from '../../src/modules/accounting/costs.service';
import { reverseStockMovement } from '../../src/modules/accounting/stock-reversal.service';
import { allowedBranchIds } from '../../src/modules/branch/branch.service';
import { traceStockLot } from '../../src/modules/accounting/stock-lot-trace.service';

/**
 * 079 WP-16 T137-01 (#1232, G59, FR-062/FR-063/FR-064, INV-11): the read-only trace of one lot across the branches it reached.
 *
 * Three of master plan §14.7's four drills are here - a split lot, an already consumed lot, and an attempted cross-tenant lookup - and each one asserts the
 * quantities it reconciles, not that a call returned. The fourth, a storage excursion, is not here and cannot be: there is no storage profile and no condition
 * reading anywhere in the tree, and an excursion ties to a documented hold, investigation and release, which is the recall lifecycle that waits on a product
 * decision. This file does not pretend to be the four drills.
 *
 * The identity every case asserts is `on hand = received + moved` per branch and in total, where the three numbers come from three different tables written by
 * three different paths: the lot detail under each shelf, the receipt lines that named the lot, and the signed lot movement record.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const LATER = '2099-06-30';

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const clinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const main = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const second = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Second', code: 'SECOND' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: main.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}-${randomUUID().slice(0, 8)}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });
  // Load-bearing, not decoration: `receiveStock` writes a lot only for an item the clinic tracks by lot, so without this line the receipts below carry lot
  // numbers that nothing records, no lot row exists, and every case here would trace nothing. The tracking flag is what makes the batch real.
  await asClinic(organization.id, (tx) => setStockItemLotTracking(tx, { organizationId: organization.id, actorId: owner.id, itemId: item.id,
    tracksLots: true }));

  const receive = (quantity_milli: string, key: string, line: { branch_id: string; lot_number: string }) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: line.branch_id, receipt_number: key, received_on: '2027-01-05',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500', lot_number: line.lot_number, expires_on: LATER }] },
    }));
  const move = (kind: 'consumption' | 'transfer' | 'loss', quantity_milli: string, key: string,
    line: { branch_id: string; target_branch_id?: string }) =>
    asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${key}`,
      body: { branch_id: line.branch_id, movement_kind: kind, effective_day: '2027-01-12', reason: 'T137-01 trace',
        ...(line.target_branch_id ? { target_branch_id: line.target_branch_id } : {}),
        lines: [{ item_id: item.id, quantity_milli }] },
    }));
  const trace = (lotId: string) => asClinic(organization.id, (tx) => traceStockLot(tx, { organizationId: organization.id, lotId }));
  const reverse = (movementId: string, key: string) => asClinic(organization.id, (tx) => reverseStockMovement(tx, {
    organizationId: organization.id, actorId: owner.id, movementId, reason: 'T137-01 trace reversal', idempotencyKey: `reversal-${key}` }));
  /** The trace as a member restricted to one branch sees it: the same call the controller makes, with `allowedBranchIds()` in the request's context. */
  const traceAs = (branchId: string, lotId: string) => runAsOrganization(organization.id, () => {
    setContextBranchAccess({ active: branchId, allowed: [branchId] });
    return withRequestOrganization(organization.id, (tx) => traceStockLot(tx, { organizationId: organization.id, lotId,
      branchIds: allowedBranchIds() }));
  });
  const lotsOf = () => prisma.accountingStockLot.findMany({ where: { organization_id: organization.id, item_id: item.id } });
  const allocationRows = () => prisma.accountingStockLotAllocation.findMany({ where: { organization_id: organization.id, item_id: item.id },
    select: { branch_id: true, storage_location_id: true, quantity_milli: true } });
  const lotRows = (lotId: string) => prisma.accountingStockLotMovement.findMany({ where: { organization_id: organization.id, lot_id: lotId },
    select: { branch_id: true, quantity_milli: true } });
  const auditCount = () => prisma.auditLog.count({ where: { organization_id: organization.id } });

  return { organization, main, second, owner, item, supplier, book, receive, move, trace, traceAs, reverse, lotsOf, allocationRows, lotRows,
    auditCount };
};

describe('a lot split across branches traces to every place it reached (079 WP-16 T137-01, INV-11)', () => {
  it('reconciles received, moved and on hand per branch after a transfer', async () => {
    const c = await clinic('Trace split lot clinic');
    await c.receive('3000', 'R-1', { branch_id: c.main.id, lot_number: 'SUP-SPLIT' });
    const [lot] = await c.lotsOf();
    await c.move('transfer', '1000', 'M-1', { branch_id: c.main.id, target_branch_id: c.second.id });

    // The premise, asserted where the split is created: the lot sits on two branches and the movement record has a row for each side of the transfer.
    const allocations = await c.allocationRows();
    expect(allocations.map((row) => row.branch_id).sort()).toEqual([c.main.id, c.second.id].sort());
    expect(allocations.reduce((sum, row) => sum + row.quantity_milli, 0n)).toBe(3000n);
    const rows = await c.lotRows(lot.id);
    expect(rows.map((row) => row.branch_id).sort()).toEqual([c.main.id, c.second.id].sort());
    expect(rows.reduce((sum, row) => sum + row.quantity_milli, 0n)).toBe(0n);

    const trace = await c.trace(lot.id);

    expect(trace.lot).toMatchObject({ id: lot.id, lot_number: 'SUP-SPLIT', item_id: c.item.id, tracks_lots: true });
    expect(trace.branches).toHaveLength(2);
    const from = trace.branches.find((branch) => branch.branch_id === c.main.id)!;
    const to = trace.branches.find((branch) => branch.branch_id === c.second.id)!;
    // The branch it left: 3000 arrived, 1000 left, 2000 on the shelf - and the identity holds with the numbers the trace reports.
    expect(from).toMatchObject({ branch_name: 'Main', received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000', reconciles: true });
    expect(from.by_kind).toEqual([{ movement_kind: 'transfer', moved_milli: '-1000' }]);
    expect(from.shelves.reduce((sum, shelf) => sum + BigInt(shelf.quantity_milli), 0n)).toBe(2000n);
    // The branch it reached: nothing was received there, the transfer is the only movement, and the shelf says the same 1000.
    expect(to).toMatchObject({ branch_name: 'Second', received_milli: '0', moved_milli: '1000', on_hand_milli: '1000', reconciles: true });
    expect(to.by_kind).toEqual([{ movement_kind: 'transfer', moved_milli: '1000' }]);
    expect(to.movements).toHaveLength(1);
    expect(to.movements[0]).toMatchObject({ movement_kind: 'transfer', quantity_milli: '1000', reverses_movement_id: null });
    // Across the clinic the batch is whole: 3000 received, no net movement, 3000 on shelves.
    expect(trace.totals).toMatchObject({ received_milli: '3000', moved_milli: '0', on_hand_milli: '3000', reconciles: true });
  });
});

describe('a lot that was partly consumed traces to what left and what remains (079 WP-16 T137-01)', () => {
  it('reports the consumed quantity and the remaining stock with the identity still holding', async () => {
    const c = await clinic('Trace consumed lot clinic');
    await c.receive('3000', 'R-1', { branch_id: c.main.id, lot_number: 'SUP-USED' });
    const [lot] = await c.lotsOf();
    await c.move('consumption', '1000', 'M-1', { branch_id: c.main.id });

    // The premise: 2000 still on the shelf and a signed movement row of -1000, so the trace below is reading a lot that was actually used.
    const allocations = await c.allocationRows();
    expect(allocations.reduce((sum, row) => sum + row.quantity_milli, 0n)).toBe(2000n);
    await expect(c.lotRows(lot.id)).resolves.toMatchObject([{ branch_id: c.main.id, quantity_milli: -1000n }]);

    const trace = await c.trace(lot.id);

    const main = trace.branches.find((branch) => branch.branch_id === c.main.id)!;
    expect(main).toMatchObject({ received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000', reconciles: true });
    expect(main.by_kind).toEqual([{ movement_kind: 'consumption', moved_milli: '-1000' }]);
    // The consumed batch cannot be blocked and cannot be traced to a patient here - that follow-up is restricted to authorised clinical staff and is not part
    // of this read. What the trace answers is that 1000 left through usage and 2000 is still on this shelf.
    expect(main.movements[0]).toMatchObject({ movement_kind: 'consumption', quantity_milli: '-1000' });
    expect(trace.totals).toMatchObject({ received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000', reconciles: true });
  });
});

describe('a lot from another clinic is not found, not answered with an empty trace (079 WP-16 T137-01)', () => {
  it('refuses the trace and writes no access record, because no read record exists to write', async () => {
    const ours = await clinic('Trace cross tenant ours');
    const theirs = await clinic('Trace cross tenant theirs');
    await theirs.receive('500', 'R-1', { branch_id: theirs.main.id, lot_number: 'SUP-THEIRS' });
    const [theirLot] = await theirs.lotsOf();

    // The premise: their lot is real and traces inside their own clinic, so the refusal below is about the organisation boundary and not about a lot that does
    // not exist anywhere.
    const theirTrace = await theirs.trace(theirLot.id);
    expect(theirTrace.totals).toMatchObject({ on_hand_milli: '500', reconciles: true });

    const auditBefore = await ours.auditCount();
    await expect(ours.trace(theirLot.id)).rejects.toMatchObject({ status: 404, messageKey: 'accounting.stock_lot_not_found' });
    // Not found rather than an empty answer: an empty trace would be indistinguishable from a lot that exists and holds nothing, and those are different facts.
    // Nothing of theirs appears in our own read either.
    expect((await ours.allocationRows()).every((row) => row.branch_id !== theirs.main.id)).toBe(true);
    // The artifact names an access record for this drill. There is none to leave - reads are not audited in this codebase - so the case asserts the honest
    // position rather than inventing a table: the refused trace writes nothing.
    await expect(ours.auditCount()).resolves.toBe(auditBefore);
  });
});

describe('a loss and its reversal read as signed movements, not as a smaller number (079 WP-16 T137-01)', () => {
  it('shows the loss, then the reversal that undid it, with the identity holding at each step', async () => {
    const c = await clinic('Trace loss reversal clinic');
    await c.receive('3000', 'R-1', { branch_id: c.main.id, lot_number: 'SUP-LOSS' });
    const [lot] = await c.lotsOf();
    const loss = await c.move('loss', '1000', 'M-1', { branch_id: c.main.id });

    // The premise before the reversal: the loss really moved 1000 out of the shelf, so the trace below is reading a loss and not an empty history.
    await expect(c.lotRows(lot.id)).resolves.toMatchObject([{ branch_id: c.main.id, quantity_milli: -1000n }]);
    const afterLoss = await c.trace(lot.id);
    expect(afterLoss.branches[0]).toMatchObject({ received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000', reconciles: true });
    expect(afterLoss.branches[0].by_kind).toEqual([{ movement_kind: 'loss', moved_milli: '-1000' }]);

    await c.reverse(loss.id, 'V-1');

    // The premise the reversal has to meet: a second movement exists, it reverses the loss, and it carries a positive row for the same lot and shelf.
    const rows = await c.lotRows(lot.id);
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + row.quantity_milli, 0n)).toBe(0n);

    const afterReversal = await c.trace(lot.id);
    const main = afterReversal.branches[0];
    // The signed rows are what the trace reports, so a loss and its reversal net to zero rather than cancelling somewhere invisible: the shelf is back to 3000,
    // the history still shows both, and the reversal names the movement it undid.
    expect(main).toMatchObject({ received_milli: '3000', moved_milli: '0', on_hand_milli: '3000', reconciles: true });
    expect(main.by_kind).toEqual([{ movement_kind: 'loss', moved_milli: '-1000' }, { movement_kind: 'reversal', moved_milli: '1000' }]);
    expect(main.movements.map((movement) => movement.movement_kind)).toEqual(['loss', 'reversal']);
    expect(main.movements[1].reverses_movement_id).toBe(loss.id);
    expect(afterReversal.totals).toMatchObject({ received_milli: '3000', moved_milli: '0', on_hand_milli: '3000', reconciles: true });
  });
});

describe('a member restricted to some branches traces only those branches (079 WP-16 T137-01)', () => {
  it('answers from the permitted branches rather than filtering a whole-clinic total afterwards', async () => {
    const c = await clinic('Trace branch scope clinic');
    await c.receive('3000', 'R-1', { branch_id: c.main.id, lot_number: 'SUP-SCOPED' });
    const [lot] = await c.lotsOf();
    await c.move('transfer', '1000', 'M-1', { branch_id: c.main.id, target_branch_id: c.second.id });

    // The premise: with whole-clinic access the lot is on two branches and totals 3000, so the scoped answer below is a narrowing rather than the only answer.
    const whole = await c.trace(lot.id);
    expect(whole.branches.map((branch) => branch.branch_id).sort()).toEqual([c.main.id, c.second.id].sort());
    expect(whole.totals).toMatchObject({ on_hand_milli: '3000', reconciles: true });

    const restricted = await c.traceAs(c.main.id, lot.id);

    // One branch, its own numbers, and a total that is this branch's rather than the clinic's - the aggregate is built from what was permitted.
    expect(restricted.branches).toHaveLength(1);
    expect(restricted.branches[0]).toMatchObject({ branch_id: c.main.id, received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000',
      reconciles: true });
    expect(restricted.totals).toMatchObject({ received_milli: '3000', moved_milli: '-1000', on_hand_milli: '2000', reconciles: true });
    expect(restricted.branches.some((branch) => branch.branch_id === c.second.id)).toBe(false);
  });
});
