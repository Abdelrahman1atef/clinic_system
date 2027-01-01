import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, listStockBalances, receiveStock, recordStockMovement, setStockItemLotTracking } from '../../src/modules/accounting/costs.service';
import { lotQuantitiesOf } from '../../src/modules/accounting/stock-lots';

/**
 * 079 WP-16 T103-01 (#1051, G59, FR-062, FR-064, INV-04): the behaviour of lots and expiry - what a tracked item's receipt must carry, which lot a
 * consumption takes, and what expired stock may not do.
 *
 * The line the decisions drew, and the one this file has to hold: stock that predates lots, and stock of an item nobody switched tracking on for, is
 * grandfathered as untracked. It stays issuable, it shows as its own number, and it is never an error. A tracked item that arrives with no lot is a
 * different situation with a different answer - a refusal naming the two fields the batch is missing - and the two must not read as the same thing.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

/** Always in the past, and always in the future, whatever day the suite runs on: the clinic's day is read from the book, so a fixed date would rot. */
const EXPIRED = '2020-01-01';
const LATER = '2099-06-30';
const SOONER = '2099-03-31';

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

  /** Receive `quantity_milli` of one item, optionally naming a lot and a shelf. */
  const receive = (quantity_milli: string, key: string,
    line: { item_id?: string; lot_number?: string; expires_on?: string; storage_location_id?: string } = {}) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: '2027-01-01',
        lines: [{ item_id: line.item_id ?? item.id, quantity_milli, unit_cost_minor: '1500',
          ...(line.lot_number ? { lot_number: line.lot_number } : {}), ...(line.expires_on ? { expires_on: line.expires_on } : {}),
          ...(line.storage_location_id ? { storage_location_id: line.storage_location_id } : {}) }] },
    }));
  const consume = (quantity_milli: string, key: string, storage_location_id?: string) =>
    asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${key}`,
      body: { branch_id: branch.id, movement_kind: 'consumption', effective_day: '2027-01-02', reason: 'T103-01 behaviour',
        lines: [{ item_id: item.id, quantity_milli, ...(storage_location_id ? { storage_location_id } : {}) }] },
    }));
  const track = (tracks_lots: boolean) => asClinic(organization.id, (tx) => setStockItemLotTracking(tx, {
    organizationId: organization.id, actorId: owner.id, itemId: item.id, tracksLots: tracks_lots }));
  const balances = () => asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));
  const balanceOf = async (itemId = item.id) => (await balances()).find((row) => row.item_id === itemId);
  const lotsOf = (itemId = item.id) => prisma.accountingStockLot.findMany({ where: { organization_id: organization.id, item_id: itemId },
    orderBy: { lot_number: 'asc' } });
  const shelfDetailOf = async (lotId: string) => prisma.accountingStockLotAllocation.findFirst({ where: {
    organization_id: organization.id, lot_id: lotId }, select: { quantity_milli: true, storage_location_id: true } });
  /** What the module shows for one shelf: its lots, with the number and the date a person reads. */
  const shelfLotsOf = (locationId: string) => asClinic(organization.id, (tx) => lotQuantitiesOf(tx, {
    organizationId: organization.id, bookId: book.id, itemId: item.id, branchId: branch.id, locationId }));
  /** A second shelf on the same branch, for the cases where the shelf is the question. */
  const secondShelf = async () => {
    const first = await prisma.storageLocation.findFirstOrThrow({ where: { organization_id: organization.id },
      select: { id: true, warehouse_id: true } });
    return prisma.storageLocation.create({ data: { organization_id: organization.id, warehouse_id: first.warehouse_id,
      code: 'SECOND', name: 'Second shelf' } });
  };

  return { organization, branch, owner, item, supplier, book, receive, consume, track, balances, balanceOf, lotsOf, shelfDetailOf, shelfLotsOf,
    secondShelf };
};

describe('a tracked item cannot be received without its batch (079 WP-16 T103-01)', () => {
  it('refuses a receipt line that names no lot number, and writes nothing', async () => {
    const c = await clinic('Lots tracked receipt clinic');
    // The premise, asserted where it is created: the item really is tracked before the receipt is offered, so the refusal below is about the batch rather
    // than about a flag that never took.
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });

    // This is the newly-tracked case, and it is a refusal about the request: the clinic has said this item is tracked, and the line is missing the two facts
    // the batch is. It is not the message any grandfathered quantity gets - that stock produces no message at all.
    await expect(c.receive('5000', 'R-1')).rejects.toMatchObject({ status: 400, messageKey: 'errors.validation_error',
      details: [{ field: 'lines.0.lot_number', key: 'accounting.lot_number_required' },
        { field: 'lines.0.expires_on', key: 'accounting.lot_expiry_required' }] });

    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: c.organization.id } })).toBe(0);
    expect(await prisma.accountingStockLot.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });

  it('refuses an expiry alone as well, so the date is not the optional half of the pair', async () => {
    const c = await clinic('Lots tracked expiry clinic');
    // The premise, asserted where it is created: the item really is tracked before the receipt is offered, so the refusal below is about the batch rather
    // than about a flag that never took.
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });

    await expect(c.receive('5000', 'R-1', { lot_number: 'SUP-LOT-1' })).rejects.toMatchObject({ status: 400,
      details: [{ field: 'lines.0.expires_on', key: 'accounting.lot_expiry_required' }] });
  });

  it('writes the lot and the shelf detail when the batch is named', async () => {
    const c = await clinic('Lots tracked lot clinic');
    // The premise, asserted where it is created: the item really is tracked before the receipt is offered, so the refusal below is about the batch rather
    // than about a flag that never took.
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });
    await c.receive('5000', 'R-1', { lot_number: 'SUP-LOT-1', expires_on: LATER });

    const [lot] = await c.lotsOf();
    const line = await prisma.accountingStockReceiptLine.findFirstOrThrow({ where: { organization_id: c.organization.id } });

    expect(lot).toMatchObject({ lot_number: 'SUP-LOT-1', item_id: c.item.id });
    expect(lot.expires_on?.toISOString().slice(0, 10)).toBe(LATER);
    expect(line.lot_id).toBe(lot.id);
    // The lot detail is the lot dimension of the shelf allocation, so the two agree from the first write.
    await expect(c.shelfDetailOf(lot.id)).resolves.toMatchObject({ quantity_milli: 5000n });
  });

  it('refuses the same lot number carrying a different expiry, and writes no second batch', async () => {
    const c = await clinic('Lots expiry conflict clinic');
    // The premise, asserted where it is created: the item really is tracked before the receipt is offered, so the refusal below is about the batch rather
    // than about a flag that never took.
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });
    await c.receive('1000', 'R-1', { lot_number: 'SUP-DUP', expires_on: LATER });

    // The premise, asserted rather than assumed: one batch exists, and it carries the date the first receipt named. Without this the refusal below could
    // come from anything - a missing lot, a closed book, a bad line - and a green run would say nothing about the expiry rule.
    const before = await c.lotsOf();
    expect(before).toHaveLength(1);
    expect(before[0].expires_on?.toISOString().slice(0, 10)).toBe(LATER);

    // A lot number identifies a batch, so the same number arriving twice is the same lot. What it cannot be is the same number with a different date: that is
    // a mis-typed expiry or a different batch wearing an old number, and either way a recall would read the wrong date.
    await expect(c.receive('1000', 'R-2', { lot_number: 'SUP-DUP', expires_on: SOONER })).rejects.toMatchObject({ status: 409,
      messageKey: 'accounting.lot_expiry_conflict' });

    // Nothing was written by the refused receipt, and the batch still carries the date it was created with.
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: c.organization.id } })).toBe(1);
    expect(await c.lotsOf()).toHaveLength(1);
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '1000' });
  });
});

describe('stock with no lot behind it is untracked, not an error (079 WP-16 T103-01)', () => {
  it('takes an untracked item with no lot exactly as before, and shows the quantity as untracked', async () => {
    const c = await clinic('Lots untracked clinic');
    await c.receive('5000', 'R-1');

    expect(await c.balanceOf()).toMatchObject({ quantity_milli: '5000', available_milli: '5000', expired_milli: '0', untracked_milli: '5000', tracked: false });
    // Nothing refused and nothing manufactured: the receipt line keeps no lot, and the lot table stays empty.
    expect(await prisma.accountingStockLot.count({ where: { organization_id: c.organization.id } })).toBe(0);
    expect((await prisma.accountingStockReceiptLine.findFirstOrThrow({ where: { organization_id: c.organization.id } })).lot_id).toBeNull();
  });

  it('goes on issuing it after tracking is switched on, and says how much stays untracked', async () => {
    const c = await clinic('Lots grandfathered clinic');
    await c.receive('5000', 'R-1');

    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true, untracked_milli: '5000' });

    // The switch is about the next receipt, not about the stock already on the shelf: the batch of 5000 has no lot and is still issuable, and the receipt
    // that comes next has to carry one. Those are the two situations the decisions separated.
    await expect(c.consume('5000', 'C-1')).resolves.toMatchObject({ movement_kind: 'consumption' });
    // Both fields, not just the first one the refusal happens to list: a case that asserted the number alone would pass even if the date had stopped being
    // required, which is half the rule.
    await expect(c.receive('1000', 'R-2')).rejects.toMatchObject({ status: 400, details: [
      { field: 'lines.0.lot_number', key: 'accounting.lot_number_required' },
      { field: 'lines.0.expires_on', key: 'accounting.lot_expiry_required' }] });
  });
});

describe('consumption may not be how expired stock leaves (079 WP-16 T103-01)', () => {
  it('refuses a consumption that would have to use an expired lot, and names the lot and its date', async () => {
    const c = await clinic('Lots expired refusal clinic');
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });
    await c.receive('3000', 'R-1', { lot_number: 'SUP-EXP', expires_on: EXPIRED });
    await c.receive('2000', 'R-2', { lot_number: 'SUP-FRESH', expires_on: LATER });

    // The premise, read from the same figures the refusal will report: 5000 on the shelf, 3000 of it expired, both batches written. A refusal case whose
    // setup silently failed would otherwise be green on a refusal that came from somewhere else.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', available_milli: '5000', expired_milli: '3000' });
    expect((await c.lotsOf()).map((lot) => lot.lot_number).sort()).toEqual(['SUP-EXP', 'SUP-FRESH']);

    // 5000 held, 3000 of it expired: 2000 may be consumed, and 4000 would have to reach into the expired batch.
    await expect(c.consume('4000', 'C-1')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.lot_expired', details: {
      requested_milli: '4000', issuable_milli: '2000', expired_milli: '3000',
      lots: [{ lot_number: 'SUP-EXP', expires_on: EXPIRED, quantity_milli: '3000' }] } });
    // Nothing moved: a refused consumption leaves the balance and the lots exactly as they were.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000' });
  });

  it('consumes the unexpired lot happily, and then refuses the next unit', async () => {
    const c = await clinic('Lots expired boundary clinic');
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });
    await c.receive('3000', 'R-1', { lot_number: 'SUP-EXP', expires_on: EXPIRED });
    await c.receive('2000', 'R-2', { lot_number: 'SUP-FRESH', expires_on: LATER });

    // The premise: exactly one unexpired unit of work is available before the first consumption, which is what makes "the next unit is refused" a boundary
    // rather than a guess.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', expired_milli: '3000' });

    await expect(c.consume('2000', 'C-1')).resolves.toMatchObject({ movement_kind: 'consumption' });
    await expect(c.consume('1', 'C-2')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.lot_expired' });
  });

  it('keeps available where it was and shows the expired quantity beside it', async () => {
    const c = await clinic('Lots expired figure clinic');
    await c.track(true);
    await c.receive('3000', 'R-1', { lot_number: 'SUP-EXP', expires_on: EXPIRED });
    await c.receive('2000', 'R-2', { lot_number: 'SUP-FRESH', expires_on: LATER });

    // Available is the balance minus the holds and nothing else: the day passing moves `expired_milli`, not `available_milli`, so a screen does not change
    // its answer overnight for a reason it cannot show.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', available_milli: '5000', expired_milli: '3000', untracked_milli: '0', tracked: true });
  });

  it('reads expiry from the shelf that was selected, while available stays the whole branch', async () => {
    const c = await clinic('Lots two shelves clinic');
    await expect(c.track(true)).resolves.toMatchObject({ tracks_lots: true });
    // One expired batch on the default shelf, one valid batch on the second: the same item, the same branch, two answers about expiry. The first receipt is
    // what creates the branch's shelf - the accounting defaults are ensured inside it - so the second shelf is asked for after that, not before anything has
    // been received. The helper still only reads the shelf that exists; it does not invent one, because inventing it would be a different state.
    await c.receive('3000', 'R-1', { lot_number: 'SUP-EXP', expires_on: EXPIRED });
    const second = await c.secondShelf();
    await c.receive('2000', 'R-2', { lot_number: 'SUP-FRESH', expires_on: LATER, storage_location_id: second.id });

    // The premise, asserted: the two batches really are on two different shelves, so the shelf read below is a choice rather than the only shelf there is.
    const expired = (await c.lotsOf()).find((lot) => lot.lot_number === 'SUP-EXP')!;
    const fresh = (await c.lotsOf()).find((lot) => lot.lot_number === 'SUP-FRESH')!;
    const expiredShelf = (await c.shelfDetailOf(expired.id))!;
    const freshShelf = (await c.shelfDetailOf(fresh.id))!;
    expect(expiredShelf.storage_location_id).not.toBe(freshShelf.storage_location_id);
    expect(freshShelf.storage_location_id).toBe(second.id);

    // What the shelf says is the truth about that shelf: the expired one carries its date, the valid one carries its own.
    await expect(c.shelfLotsOf(expiredShelf.storage_location_id)).resolves.toMatchObject([
      { lot_number: 'SUP-EXP', quantity_milli: 3000n, expires_on: expired.expires_on }]);
    await expect(c.shelfLotsOf(freshShelf.storage_location_id)).resolves.toMatchObject([
      { lot_number: 'SUP-FRESH', quantity_milli: 2000n, expires_on: fresh.expires_on }]);

    // The branch balance is not a shelf: it adds the two together, so available is the whole 5000 and the expired figure names the part that is not usable.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', available_milli: '5000', expired_milli: '3000', untracked_milli: '0' });

    // Consumption is answered per shelf, which is the point: the valid batch may be used where it stands, and the expired shelf refuses even though the
    // branch holds 2000 usable units elsewhere - stock does not teleport between shelves to satisfy a request.
    await expect(c.consume('2000', 'C-1', second.id)).resolves.toMatchObject({ movement_kind: 'consumption' });
    await expect(c.consume('1', 'C-2', expiredShelf.storage_location_id)).rejects.toMatchObject({ status: 409, messageKey: 'accounting.lot_expired',
      details: { issuable_milli: '0', expired_milli: '3000' } });
    // The refused line moved nothing, and the branch figure still counts both shelves.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '3000', available_milli: '3000', expired_milli: '3000' });
  });
});

describe('FEFO picks the soonest expiry, whatever order the batches arrived in (079 WP-16 T103-01, INV-04)', () => {
  it('takes from the lot that expires first even though it arrived second', async () => {
    const c = await clinic('Lots fefo clinic');
    await c.track(true);
    await c.receive('1000', 'R-1', { lot_number: 'SUP-LATER', expires_on: LATER });
    await c.receive('1000', 'R-2', { lot_number: 'SUP-SOONER', expires_on: SOONER });

    // The premise of a FEFO case: two batches, both unexpired, with different dates, and the sooner one received second. A case that skipped this could pass
    // while the shelf held one lot, and prove nothing about order.
    const shelf = await c.shelfLotsOf((await c.shelfDetailOf((await c.lotsOf())[0].id))!.storage_location_id);
    expect(shelf.map((lot) => lot.lot_number).sort()).toEqual(['SUP-LATER', 'SUP-SOONER']);
    expect(shelf.reduce((sum, lot) => sum + lot.quantity_milli, 0n)).toBe(2000n);

    await c.consume('500', 'C-1');

    const sooner = (await c.lotsOf()).find((lot) => lot.lot_number === 'SUP-SOONER')!;
    const later = (await c.lotsOf()).find((lot) => lot.lot_number === 'SUP-LATER')!;
    // First expired, first out is a physical selection, and it is deliberately not the cost order: the cost layers are FIFO over the receipt lines and are
    // untouched by this, which is what INV-04 asks for.
    await expect(c.shelfDetailOf(sooner.id)).resolves.toMatchObject({ quantity_milli: 500n });
    await expect(c.shelfDetailOf(later.id)).resolves.toMatchObject({ quantity_milli: 1000n });
  });

  it('leaves an untracked item moving exactly as it did, with no lot detail written', async () => {
    const c = await clinic('Lots untracked issue clinic');
    await c.receive('5000', 'R-1');

    await expect(c.consume('5000', 'C-1')).resolves.toMatchObject({ movement_kind: 'consumption' });
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '0', available_milli: '0', expired_milli: '0', untracked_milli: '0' });
    expect(await prisma.accountingStockLotAllocation.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });
});
