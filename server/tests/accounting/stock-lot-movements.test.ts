import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, recordStockMovement } from '../../src/modules/accounting/costs.service';
import { reverseStockMovement } from '../../src/modules/accounting/stock-reversal.service';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T103-01 (#1051, #1225, G59, FR-062, FR-064, INV-04): what a movement records about the lots it took, and what a reversal does with it.
 *
 * The defect this file exists for: a reversal used to put back the balance, the cost layer and the shelf allocation and nothing about lots, so tracked stock
 * came back as stock with no batch behind it - and on a loss, which is how expired stock leaves the building, expired stock came back as untracked stock that
 * the expiry check could not see. Every case here asserts the four things together, because restoring three of them is the defect.
 *
 * The lot detail is seeded directly rather than received: writing lots on a receipt is the next slice (#1226), and seeding it here is what makes these cases
 * a test of the movement and the reversal instead of a test of the receipt.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const EXPIRED = '2020-01-01';
const meta = { ip_address: '127.0.0.1', user_agent: 'test' };

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const clinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: branch.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}-${randomUUID().slice(0, 8)}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

  const receive = (quantity_milli: string, key: string, options: { targetBranchId?: string; unitCostMinor?: string; storageLocationId?: string } = {}) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: options.targetBranchId ?? branch.id, receipt_number: key, received_on: '2027-01-01',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: options.unitCostMinor ?? '1500',
          ...(options.storageLocationId ? { storage_location_id: options.storageLocationId } : {}) }] },
    }));
  const move = (kind: 'consumption' | 'loss' | 'transfer', quantity_milli: string, key: string, targetBranchId?: string) =>
    asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${key}`,
      body: { branch_id: branch.id, movement_kind: kind, effective_day: '2027-01-02', reason: `T103-01 ${kind}`,
        ...(targetBranchId ? { target_branch_id: targetBranchId } : {}),
        lines: [{ item_id: item.id, quantity_milli }] },
    }));
  const reverse = (movementId: string, key: string) => asClinic(organization.id, (tx) => reverseStockMovement(tx, {
    organizationId: organization.id, actorId: owner.id, movementId, idempotencyKey: `reversal-${key}`, reason: 'mis-issued',
  }));

  /** The shelf a branch's stock of this item sits on, which is the one the movement will take from. */
  const shelfOf = async (branchId = branch.id) => (await prisma.accountingStockAllocation.findFirstOrThrow({
    where: { organization_id: organization.id, item_id: item.id, branch_id: branchId }, select: { storage_location_id: true } })).storage_location_id;
  /**
   * Put a batch behind stock that is already on the shelf: the lot row and its detail. This is the state the receipt path will write once #1226 lands, and
   * seeding it directly keeps these cases about the movement and the reversal.
   */
  const attachLot = async (lot_number: string, expires_on: string | null, quantity_milli: bigint, branchId = branch.id) => {
    const storage_location_id = await shelfOf(branchId);
    const lot = await prisma.accountingStockLot.create({ data: { organization_id: organization.id, book_id: book.id, item_id: item.id,
      lot_number, expires_on: expires_on ? new Date(`${expires_on}T00:00:00.000Z`) : null } });
    await prisma.accountingStockLotAllocation.create({ data: { organization_id: organization.id, book_id: book.id, item_id: item.id,
      branch_id: branchId, storage_location_id, lot_id: lot.id, quantity_milli } });
    return { lot, storage_location_id };
  };

  /** A second shelf in the branch, so a case can put stock with no lot behind it on one and a batch on the other. */
  const anotherShelf = async (code: string) => {
    const store = await prisma.warehouse.findFirstOrThrow({ where: { organization_id: organization.id, branch_id: branch.id } });
    const location = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code, name: `Aisle ${code}` },
      { id: owner.id, organization_id: organization.id }, meta));
    return location.id;
  };
  const balanceOf = async (branchId = branch.id) => prisma.accountingStockBalance.findFirstOrThrow({ where: {
    organization_id: organization.id, item_id: item.id, branch_id: branchId } });
  const lotDetailOf = async (lotId: string, branchId = branch.id) => prisma.accountingStockLotAllocation.findFirst({ where: {
    organization_id: organization.id, item_id: item.id, branch_id: branchId, lot_id: lotId }, select: { quantity_milli: true, storage_location_id: true } });
  /** The sum of the lot detail on one shelf, which is what the invariant is about. */
  const lotDetailOn = async (storage_location_id: string, branchId = branch.id) => {
    const rows = await prisma.accountingStockLotAllocation.findMany({ where: { organization_id: organization.id, item_id: item.id,
      branch_id: branchId, storage_location_id }, select: { quantity_milli: true } });
    return rows.reduce((sum, row) => sum + row.quantity_milli, 0n);
  };
  const allocationOn = async (storage_location_id: string, branchId = branch.id) => (await prisma.accountingStockAllocation.findFirstOrThrow({
    where: { organization_id: organization.id, item_id: item.id, branch_id: branchId, storage_location_id },
    select: { quantity_milli: true } })).quantity_milli;
  const lotRowsOf = (movementId: string) => prisma.accountingStockLotMovement.findMany({ where: {
    organization_id: organization.id, movement_id: movementId }, orderBy: { sequence: 'asc' },
    select: { branch_id: true, storage_location_id: true, lot_id: true, quantity_milli: true } });

  return { organization, branch, owner, item, supplier, book, receive, move, reverse, attachLot, anotherShelf, balanceOf, lotDetailOf, lotDetailOn,
    allocationOn, lotRowsOf, shelfOf };
};

describe('a consumption records the lot it took and a reversal puts it back (079 WP-16 T103-01)', () => {
  it('restores the lot detail together with the balance, the cost layer and the shelf', async () => {
    const c = await clinic('Lot movement consumption clinic');
    await c.receive('5000', 'R-1');
    const { lot, storage_location_id } = await c.attachLot('SUP-LOT-1', '2099-06-30', 5000n);
    const layerBefore = await prisma.accountingStockLayer.findFirstOrThrow({ where: { organization_id: c.organization.id, item_id: c.item.id } });

    const movement = await c.move('consumption', '2000', 'C-1');
    // The movement recorded what it took, signed and on the shelf it left.
    await expect(c.lotRowsOf(movement.id)).resolves.toMatchObject([{ branch_id: c.branch.id, storage_location_id, lot_id: lot.id,
      quantity_milli: -2000n }]);
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 3000n, storage_location_id });

    const reversal = await c.reverse(movement.id, 'V-1');

    // All four, together. Three of them was the defect.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: 5000n });
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 5000n, storage_location_id });
    await expect(c.allocationOn(storage_location_id)).resolves.toBe(5000n);
    const layerAfter = await prisma.accountingStockLayer.findFirstOrThrow({ where: { organization_id: c.organization.id, item_id: c.item.id } });
    expect(layerAfter.remaining_quantity_milli).toBe(layerBefore.remaining_quantity_milli);
    expect(layerAfter.remaining_value_minor).toBe(layerBefore.remaining_value_minor);
    // And the reversal wrote the negation of what it undid, so the pair reads as one story.
    await expect(c.lotRowsOf(reversal.id)).resolves.toMatchObject([{ storage_location_id, lot_id: lot.id, quantity_milli: 2000n }]);
  });
});

describe('a loss reversal puts the expired batch back as an expired batch (079 WP-16 T103-01)', () => {
  it('restores the lot with its expiry, not just the quantity', async () => {
    const c = await clinic('Lot movement loss clinic');
    await c.receive('5000', 'R-1');
    const { lot, storage_location_id } = await c.attachLot('SUP-EXPIRED', EXPIRED, 5000n);

    const movement = await c.move('loss', '2000', 'L-1');
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 3000n });

    await c.reverse(movement.id, 'V-1');

    // The quantity comes back and so does the date it expired on - which is the whole point on this path: expired stock that left as a loss and came back
    // must come back expired, or it is stock nothing can tell is expired.
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 5000n, storage_location_id });
    const restored = await prisma.accountingStockLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(restored.expires_on?.toISOString().slice(0, 10)).toBe(EXPIRED);
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: 5000n });
  });

  it('refuses the whole reversal when the lot record is not there, rather than restoring the quantity alone', async () => {
    const c = await clinic('Lot movement refusal clinic');
    await c.receive('5000', 'R-1');
    const { lot } = await c.attachLot('SUP-EXPIRED', EXPIRED, 5000n);
    const movement = await c.move('loss', '2000', 'L-1');

    // A movement written before this record existed has no lot rows. Deleting them is how that movement looks to the reversal.
    await prisma.accountingStockLotMovement.deleteMany({ where: { organization_id: c.organization.id, movement_id: movement.id } });

    await expect(c.reverse(movement.id, 'V-1')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_lot_restore_unavailable' });

    // Nothing moved: no reversal row, no balance change, no lot detail change.
    expect(await prisma.accountingStockMovement.count({ where: { organization_id: c.organization.id, movement_kind: 'reversal' } })).toBe(0);
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: 3000n });
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 3000n });
  });
});

describe('a transfer carries the batch, and its reversal brings it back (079 WP-16 T103-01)', () => {
  it('never leaves the destination shelf holding more lot detail than its allocation, and empties it again on reversal', async () => {
    const c = await clinic('Lot movement transfer clinic');
    const other = await prisma.branch.create({ data: { organization_id: c.organization.id, name: 'Second', code: 'SECOND' } });
    await c.receive('5000', 'R-1');
    const { lot, storage_location_id: sourceShelf } = await c.attachLot('SUP-LOT-T', '2099-06-30', 5000n);

    const movement = await c.move('transfer', '2000', 'T-1', other.id);

    // Both sides recorded: out of the source shelf, onto the destination's.
    const rows = await c.lotRowsOf(movement.id);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.branch_id === c.branch.id)).toMatchObject({ storage_location_id: sourceShelf, lot_id: lot.id, quantity_milli: -2000n });
    const destinationRow = rows.find((row) => row.branch_id === other.id)!;
    expect(destinationRow).toMatchObject({ lot_id: lot.id, quantity_milli: 2000n });

    // The invariant, on quantities rather than on row counts: the destination shelf's lot detail never exceeds its allocation, and here the shelf is fully
    // tracked, so it equals it exactly.
    const destinationDetail = await c.lotDetailOn(destinationRow.storage_location_id, other.id);
    const destinationAllocation = await c.allocationOn(destinationRow.storage_location_id, other.id);
    expect(destinationDetail).toBe(2000n);
    expect(destinationDetail).toBe(destinationAllocation);
    expect(destinationDetail <= destinationAllocation).toBe(true);

    await c.reverse(movement.id, 'V-1');

    // The batch is back where it came from, and the destination shelf is empty of both the quantity and the lot detail - not one of the two.
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 5000n, storage_location_id: sourceShelf });
    await expect(c.lotDetailOn(destinationRow.storage_location_id, other.id)).resolves.toBe(0n);
    await expect(c.allocationOn(destinationRow.storage_location_id, other.id)).resolves.toBe(0n);
    await expect(c.balanceOf(other.id)).resolves.toMatchObject({ quantity_milli: 0n });
  });
});

describe('an issue that crosses two cost layers is one lot record, not two (079 WP-16 T103-01)', () => {
  it('restores the lot detail once for a FIFO issue across two layers, and leaves nothing untracked', async () => {
    const c = await clinic('Lot movement fifo clinic');
    // A fresh book arrives on moving average, which issues against the balance in a single line however many receipts stand behind it. This case is about the
    // FIFO path - one line per layer - so it switches the method before anything is received, and then asserts the two lines rather than trusting the switch.
    await prisma.accountingBook.update({ where: { id: c.book.id }, data: { stock_method: 'fifo' } });
    // Two receipts at different prices, so a consumption of 4000 crosses both layers and the movement has two cost lines for one item.
    await c.receive('3000', 'R-1', { unitCostMinor: '1500' });
    await c.receive('3000', 'R-2', { unitCostMinor: '2000' });
    const { lot, storage_location_id } = await c.attachLot('SUP-LOT-F', '2099-06-30', 6000n);

    const movement = await c.move('consumption', '4000', 'C-1');
    // The premise of the case: two cost lines for one item, and one lot record covering the whole issue.
    expect(await prisma.accountingStockMovementLine.count({ where: { organization_id: c.organization.id, movement_id: movement.id } })).toBe(2);
    await expect(c.lotRowsOf(movement.id)).resolves.toMatchObject([{ lot_id: lot.id, quantity_milli: -4000n }]);

    const reversal = await c.reverse(movement.id, 'V-1');

    // The lot detail came back once, to the shelf allocation it belongs under, and nothing is left untracked: the balance and the lot detail are the same
    // number again. Restoring inside the cost-line loop would have put 8000 back under a 6000 shelf.
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 6000n, storage_location_id });
    await expect(c.allocationOn(storage_location_id)).resolves.toBe(6000n);
    const balance = await c.balanceOf();
    expect(balance.quantity_milli).toBe(6000n);
    expect(balance.quantity_milli - (await c.lotDetailOn(storage_location_id))).toBe(0n);
    // And the reversal recorded it once: one row, +4000, not the same row twice.
    const reversalRows = await c.lotRowsOf(reversal.id);
    expect(reversalRows).toHaveLength(1);
    expect(reversalRows[0]).toMatchObject({ lot_id: lot.id, quantity_milli: 4000n });
  });
});

describe('a reversal refuses rather than guessing which lots an issue took (079 WP-16 T103-01)', () => {
  it('refuses when the issue took untracked stock and the item has lot detail elsewhere in the branch', async () => {
    const c = await clinic('Lot movement untracked issue clinic');
    // The shelf the issue will take from holds stock with no lot behind it.
    await c.receive('5000', 'R-1');
    // A second shelf holds a batch of the same item, so the branch has lot detail - but nothing connects it to the issue below.
    const otherShelf = await c.anotherShelf('B1');
    await c.receive('1000', 'R-2', { storageLocationId: otherShelf });
    const { lot } = await c.attachLot('SUP-ELSEWHERE', '2099-06-30', 1000n);
    // The lot was attached to the default shelf by the helper; move it to the second shelf so the two facts are separate.
    await prisma.accountingStockLotAllocation.deleteMany({ where: { organization_id: c.organization.id, lot_id: lot.id } });
    await prisma.accountingStockLotAllocation.create({ data: { organization_id: c.organization.id, book_id: c.book.id, item_id: c.item.id,
      branch_id: c.branch.id, storage_location_id: otherShelf, lot_id: lot.id, quantity_milli: 1000n } });

    const movement = await c.move('consumption', '3000', 'C-1');
    // It took nothing from a lot, because the shelf it took from holds none - and nothing records which batches it might have been.
    await expect(c.lotRowsOf(movement.id)).resolves.toEqual([]);

    await expect(c.reverse(movement.id, 'V-1')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_lot_restore_unavailable' });

    // Nothing moved: no reversal, the balance where the issue left it, the batch where it was.
    expect(await prisma.accountingStockMovement.count({ where: { organization_id: c.organization.id, movement_kind: 'reversal' } })).toBe(0);
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: 3000n });
    await expect(c.lotDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 1000n, storage_location_id: otherShelf });
  });
});

describe('stock with no lot behind it is untouched (079 WP-16 T103-01)', () => {
  it('moves and reverses an untracked quantity exactly as before, recording no lot', async () => {
    const c = await clinic('Lot movement untracked clinic');
    await c.receive('5000', 'R-1');

    const movement = await c.move('consumption', '2000', 'C-1');
    await expect(c.lotRowsOf(movement.id)).resolves.toEqual([]);
    await expect(c.reverse(movement.id, 'V-1')).resolves.toMatchObject({ movement_kind: 'reversal' });

    // No lot detail was created and none was needed: the reversal ran, which is the line that keeps legacy stock issuable.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: 5000n });
    expect(await prisma.accountingStockLotAllocation.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });
});
