import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, recordStockMovement, setStockItemLotTracking } from '../../src/modules/accounting/costs.service';
import { lotQuantitiesOf } from '../../src/modules/accounting/stock-lots';

/**
 * 079 WP-16 T103-02 (#1052, G59, FR-064, INV-04, INV-05): physical selection and financial layering are two different questions, and neither bends the other.
 *
 * The claim this file has to prove is not "FEFO works" - the T103-01 cases cover that - but that on a FIFO book the batch the clinic physically takes and the
 * cost layer the book charges can be different batches, in one transaction, and both are right. A case that ran on a fresh book would prove nothing here: a
 * fresh book is `moving_average`, which issues against the balance in one line and never consults a layer, so the two orderings would have nothing to disagree
 * about. Every case below therefore switches the book, asserts the switch took, and asserts the disagreement itself before it consumes.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const LATER = '2099-06-30';
const SOONER = '2099-03-31';

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const clinic = async (name: string, method: 'fifo' | 'moving_average') => {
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
  // A fresh book arrives on moving average. The method is set before anything is received, and every case reads it back rather than trusting this line.
  if (book.stock_method !== method) await prisma.accountingBook.update({ where: { id: book.id }, data: { stock_method: method } });
  // The batches only exist for an item the clinic tracks by lot, so tracking is switched on here and every case reads the flag back: without it the receipts
  // below would carry lot numbers that nothing writes, and the shelf would hold no detail to compare the cost layer against.
  await asClinic(organization.id, (tx) => setStockItemLotTracking(tx, { organizationId: organization.id, actorId: owner.id, itemId: item.id,
    tracksLots: true }));

  const receive = (quantity_milli: string, key: string,
    line: { received_on: string; unit_cost_minor: string; lot_number: string; expires_on: string }) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: line.received_on,
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: line.unit_cost_minor, lot_number: line.lot_number,
          expires_on: line.expires_on }] },
    }));
  const consume = (quantity_milli: string, key: string) => asClinic(organization.id, (tx) => recordStockMovement(tx, {
    organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${key}`,
    body: { branch_id: branch.id, movement_kind: 'consumption', effective_day: '2027-01-12', reason: 'T103-02 selection',
      lines: [{ item_id: item.id, quantity_milli }] },
  }));
  const methodNow = async () => (await prisma.accountingBook.findUniqueOrThrow({ where: { id: book.id } })).stock_method;
  /** Whether the item is tracked by lot, read back from the catalogue row the receipt reads. */
  const trackedNow = async () => (await prisma.catalogItem.findUniqueOrThrow({ where: { organization_id_id: {
    organization_id: organization.id, id: (await prisma.accountingStockItem.findUniqueOrThrow({ where: { id: item.id },
      select: { catalog_item_id: true } })).catalog_item_id! } }, select: { tracks_lots: true } })).tracks_lots;
  /** The cost layers in the order the FIFO path reads them: earliest receipt first. */
  const layers = () => prisma.accountingStockLayer.findMany({ where: { organization_id: organization.id, item_id: item.id },
    orderBy: [{ received_on: 'asc' }, { created_at: 'asc' }],
    select: { id: true, received_on: true, original_quantity_milli: true, remaining_quantity_milli: true,
      remaining_value_minor: true, receipt_line_id: true } });
  /** Which lot a layer's receipt line named: the join that makes "the layer and the batch are different things" a fact rather than a hope. */
  const lotOfLayer = async (receiptLineId: string | null) => {
    if (!receiptLineId) return null;
    const line = await prisma.accountingStockReceiptLine.findFirstOrThrow({ where: { organization_id: organization.id, id: receiptLineId },
      select: { lot_id: true, lot_number: true } });
    return line;
  };
  const lotsOf = () => prisma.accountingStockLot.findMany({ where: { organization_id: organization.id, item_id: item.id },
    orderBy: { lot_number: 'asc' } });
  const shelfLots = async () => asClinic(organization.id, (tx) => lotQuantitiesOf(tx, {
    organizationId: organization.id, bookId: book.id, itemId: item.id, branchId: branch.id }));

  return { organization, branch, owner, item, supplier, book, receive, consume, methodNow, trackedNow, layers, lotOfLayer, lotsOf, shelfLots };
};

describe('a FIFO book costs one batch while the clinic physically takes another (079 WP-16 T103-02, INV-04, INV-05)', () => {
  it('takes the soonest expiry and costs the earliest receipt, in the same transaction', async () => {
    const c = await clinic('Fefo versus fifo clinic', 'fifo');
    // The premise this whole file rests on, read back from the book rather than assumed: a fresh book is moving average, which never consults a layer.
    await expect(c.methodNow()).resolves.toBe('fifo');
    await expect(c.trackedNow()).resolves.toBe(true);

    // The batch that expires later arrives first and costs less; the batch that expires sooner arrives five days later and costs more. Under FIFO the cost
    // comes from the first line; under FEFO the stock leaves the second.
    await c.receive('1000', 'R-1', { received_on: '2027-01-05', unit_cost_minor: '1000', lot_number: 'SUP-LATER', expires_on: LATER });
    await c.receive('1000', 'R-2', { received_on: '2027-01-10', unit_cost_minor: '2000', lot_number: 'SUP-SOONER', expires_on: SOONER });

    // The premise, asserted: two layers in the order FIFO reads them, two batches, and the layer FIFO takes first is the batch that expires last. Without
    // this the case could pass on a book where the two orderings happen to coincide.
    const before = await c.layers();
    expect(before).toHaveLength(2);
    expect(before.map((layer) => layer.remaining_quantity_milli)).toEqual([1000n, 1000n]);
    const firstLot = await c.lotOfLayer(before[0].receipt_line_id);
    const secondLot = await c.lotOfLayer(before[1].receipt_line_id);
    expect(firstLot?.lot_number).toBe('SUP-LATER');
    expect(secondLot?.lot_number).toBe('SUP-SOONER');
    const lots = await c.lotsOf();
    expect(lots.map((lot) => lot.lot_number)).toEqual(['SUP-LATER', 'SUP-SOONER']);
    const [laterLot, soonerLot] = lots;
    expect((laterLot.expires_on as Date).getTime()).toBeGreaterThan((soonerLot.expires_on as Date).getTime());
    // The disagreement itself: the batch the earliest layer holds is not the batch that expires first, so FIFO and FEFO cannot both be answered by "the first
    // one" in this case.
    expect(firstLot?.lot_id).not.toBe(secondLot?.lot_id);
    expect(firstLot?.lot_number).toBe('SUP-LATER');
    expect(secondLot?.lot_number).toBe('SUP-SOONER');

    await c.consume('500', 'C-1');

    // Physical selection: FEFO took the batch that expires sooner, which is the later receipt.
    const shelf = await c.shelfLots();
    expect(shelf.find((lot) => lot.lot_number === 'SUP-SOONER')).toMatchObject({ quantity_milli: 500n });
    expect(shelf.find((lot) => lot.lot_number === 'SUP-LATER')).toMatchObject({ quantity_milli: 1000n });

    // Financial layering: FIFO charged the earlier receipt and left the later one untouched. 500 of a 1000-quantity layer worth 1000 is 500 of value.
    const after = await c.layers();
    expect(after[0]).toMatchObject({ remaining_quantity_milli: 500n, remaining_value_minor: 500n });
    expect(after[1]).toMatchObject({ remaining_quantity_milli: 1000n, remaining_value_minor: 2000n });

    // The two answers are about different batches, and that is the whole point: the clinic used the expensive batch that expires first, and the book charged the
    // cheap one that arrived first. A single "the first one" answer for both would have been wrong for one of them.
    expect(shelf.find((lot) => lot.quantity_milli === 500n)?.lot_number).toBe('SUP-SOONER');
    expect(firstLot?.lot_number).toBe('SUP-LATER');
  });

  it('agrees when the two orderings coincide, so the case above is a disagreement and not a constant', async () => {
    const c = await clinic('Fefo equals fifo clinic', 'fifo');
    await expect(c.methodNow()).resolves.toBe('fifo');
    await expect(c.trackedNow()).resolves.toBe(true);

    // Here the batch that expires sooner is also the one that arrived first, so FEFO and FIFO should both take it - and the cost should follow the same batch.
    await c.receive('1000', 'R-1', { received_on: '2027-01-05', unit_cost_minor: '1000', lot_number: 'SUP-SOONER', expires_on: SOONER });
    await c.receive('1000', 'R-2', { received_on: '2027-01-10', unit_cost_minor: '2000', lot_number: 'SUP-LATER', expires_on: LATER });

    const before = await c.layers();
    expect(before).toHaveLength(2);
    const firstLot = await c.lotOfLayer(before[0].receipt_line_id);
    expect(firstLot?.lot_number).toBe('SUP-SOONER');

    await c.consume('500', 'C-1');

    const shelf = await c.shelfLots();
    expect(shelf.find((lot) => lot.lot_number === 'SUP-SOONER')).toMatchObject({ quantity_milli: 500n });
    expect(shelf.find((lot) => lot.lot_number === 'SUP-LATER')).toMatchObject({ quantity_milli: 1000n });
    const after = await c.layers();
    expect(after[0]).toMatchObject({ remaining_quantity_milli: 500n, remaining_value_minor: 500n });
    expect(after[1]).toMatchObject({ remaining_quantity_milli: 1000n, remaining_value_minor: 2000n });
  });

  it('moves the physical batch and leaves the cost on the balance under moving average, which has no layers to bend', async () => {
    const c = await clinic('Fefo moving average clinic', 'moving_average');
    // The control: the same two receipts on the book's default method. There is no layer to disagree with, so the only claim left is the physical one.
    await expect(c.methodNow()).resolves.toBe('moving_average');
    await expect(c.trackedNow()).resolves.toBe(true);
    await c.receive('1000', 'R-1', { received_on: '2027-01-05', unit_cost_minor: '1000', lot_number: 'SUP-LATER', expires_on: LATER });
    await c.receive('1000', 'R-2', { received_on: '2027-01-10', unit_cost_minor: '2000', lot_number: 'SUP-SOONER', expires_on: SOONER });
    expect(await c.layers()).toHaveLength(2);

    await c.consume('500', 'C-1');

    const shelf = await c.shelfLots();
    expect(shelf.find((lot) => lot.lot_number === 'SUP-SOONER')).toMatchObject({ quantity_milli: 500n });
    expect(shelf.find((lot) => lot.lot_number === 'SUP-LATER')).toMatchObject({ quantity_milli: 1000n });
    // Moving average does not consume layers, so both stay exactly where they were: the cost went to the balance, not to a layer. That is what "the two stay
    // independently correct" means at the other end - changing the method changes the cost path and nothing about which batch leaves.
    const after = await c.layers();
    expect(after.map((layer) => layer.remaining_quantity_milli)).toEqual([1000n, 1000n]);
  });
});
