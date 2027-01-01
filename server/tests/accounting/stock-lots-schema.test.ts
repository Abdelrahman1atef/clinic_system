import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, recordStockMovement } from '../../src/modules/accounting/costs.service';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T103-01 (#1051, G59, FR-062, INV-04): lots and expiry, and the lot detail beneath a shelf's allocation.
 *
 * This is the schema slice, and what it has to prove is that it changed nothing: a receipt that carries a lot number keeps the text and points at no
 * lot, no lot is manufactured from that text, every item arrives untracked, and issuing stock behaves exactly as it did before the tables existed.
 * The two invariants the tables themselves carry are proven here too - one lot number per item per clinic, and a link that cannot name another clinic's lot or
 * another item's lot - because they are the reason the columns are shaped this way.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const meta = { ip_address: '127.0.0.1', user_agent: 'test' };

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

/**
 * The database refused a write on a named foreign key. Naming the constraint matters: the lot allocation row carries three foreign keys, so a bare P2003
 * would also be satisfied by the shelf link refusing the row and the case would prove nothing about the lot.
 */
const refusedBy = async (work: () => Promise<unknown>, constraint: string) => {
  const error = await work().then(() => null, (thrown: unknown) => thrown as { code?: string; meta?: unknown; message?: string });
  const seen = error === null ? 'the write succeeded' : `${String(error.code)} ${String(error.message)} ${JSON.stringify(error.meta ?? '')}`;
  if (error?.code !== 'P2003' || !JSON.stringify(error?.meta ?? error?.message ?? '').includes(constraint)) {
    throw new Error(`${constraint} was expected to refuse this row; instead ${seen}`);
  }
};

const makeClinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: branch.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}-${randomUUID().slice(0, 8)}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  return { organization, branch, owner };
};

/** A clinic with a book, one item, a supplier and one shelf - enough for a receipt that may name a lot. */
const clinic = async (name: string) => {
  const { organization, branch, owner } = await makeClinic(name);
  const actor = { id: owner.id, organization_id: organization.id };
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  const store = await asClinic(organization.id, () => warehouse.create({ branch_id: branch.id, code: 'MAIN', name: 'Main store' }, actor, meta));
  const shelf = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'A1', name: 'Aisle 1' }, actor, meta));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

  const receive = (quantity_milli: string, key: string, line: { lot_number?: string; expires_on?: string } = {}) => asClinic(organization.id, (tx) =>
    receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: '2027-01-01',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500', ...line }] },
    }));
  const move = (kind: 'consumption' | 'write_down', quantity_milli: string) => asClinic(organization.id, (tx) =>
    recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${kind}-${quantity_milli}-${randomUUID()}`,
      body: { branch_id: branch.id, movement_kind: kind, effective_day: '2027-01-02', reason: 'T103-01 schema',
        lines: [{ item_id: item.id, quantity_milli }] },
    }));
  const receiptLine = () => prisma.accountingStockReceiptLine.findFirstOrThrow({
    where: { organization_id: organization.id, item_id: item.id }, orderBy: { line_number: 'asc' },
  });
  const newItem = (sku: string) => asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku, name: sku, unit: 'box' }));
  const newLot = (lot_number: string, expires_on: string | null, itemId = item.id) => asClinic(organization.id, (tx) =>
    tx.accountingStockLot.create({ data: { organization_id: organization.id, book_id: book.id, item_id: itemId, lot_number,
      expires_on: expires_on ? new Date(`${expires_on}T00:00:00.000Z`) : null } }));

  return { organization, branch, owner, item, supplier, store, shelf, book, receive, move, receiptLine, newItem, newLot };
};

describe('the lot schema changes nothing about receiving (079 WP-16 T103-01)', () => {
  it('keeps the printed lot number and expiry on the line, and now records the batch the line names', async () => {
    const c = await clinic('Lots text clinic');
    await c.receive('5000', 'R-1', { lot_number: 'SUP-LOT-77', expires_on: '2027-06-30' });

    const line = await c.receiptLine();

    // The text still stays exactly what the supplier printed. What the default rule changed (079 WP-16 T137-01) is what happens to it: a line carrying both
    // fields turns tracking on for an item nobody has decided about, so the batch is recorded and the line names the lot it became, rather than being left as
    // free text. The old answer - text kept, no lot manufactured - is still what a clinic gets when it explicitly turns tracking off for the item, and that
    // case is pinned in `tests/accounting/lot-tracking-choice.test.ts`; the decision it protects has not been dropped, it has moved to where a clinic states it.
    expect(line).toMatchObject({ lot_number: 'SUP-LOT-77' });
    expect(line.expires_on?.toISOString().slice(0, 10)).toBe('2027-06-30');
    expect(line.lot_id).not.toBeNull();
    expect(await prisma.accountingStockLot.count({ where: { organization_id: c.organization.id } })).toBe(1);
  });

  it('arrives with every item untracked, so nothing a clinic already has changes behaviour', async () => {
    const c = await clinic('Lots flag clinic');

    const catalogue = await prisma.catalogItem.findFirstOrThrow({ where: { organization_id: c.organization.id, id: c.item.id } });

    expect(catalogue.tracks_lots).toBe(false);
  });
});

describe('what the two tables hold (079 WP-16 T103-01)', () => {
  it('one lot number per item per clinic, and the same number on another item is a different lot', async () => {
    const c = await clinic('Lots unique clinic');
    await c.newLot('SUP-LOT-1', '2027-06-30');

    await expect(c.newLot('SUP-LOT-1', '2027-07-31')).rejects.toMatchObject({ code: 'P2002' });

    // The number belongs to the item, not to the clinic: a second item may carry the same supplier number and is a different lot.
    const other = await c.newItem('MASK-M');
    await expect(c.newLot('SUP-LOT-1', null, other.id)).resolves.toMatchObject({ lot_number: 'SUP-LOT-1' });
  });

  it('an allocation cannot name another clinic\'s lot, whatever ids it is handed', async () => {
    const mine = await clinic('Lots tenant clinic');
    const theirs = await clinic('Lots other clinic');
    await mine.receive('5000', 'R-1');
    const theirLot = await theirs.newLot('SUP-LOT-9', '2027-06-30');

    // The foreign key carries the clinic, so a row naming this clinic and that lot cannot exist: the database refuses what a service could only refuse by
    // remembering to check.
    await refusedBy(() => asClinic(mine.organization.id, (tx) => tx.accountingStockLotAllocation.create({ data: {
      organization_id: mine.organization.id, book_id: mine.book.id, item_id: mine.item.id, branch_id: mine.branch.id,
      storage_location_id: mine.shelf.id, lot_id: theirLot.id, quantity_milli: 1000n } })), 'stock_lot_allocations_lot_fkey');
  });
});

describe('the lot links the database actually holds (079 WP-16 T103-01)', () => {
  it('carries the clinic, the book and the item on both links', async () => {
    const rows = await prisma.$queryRaw<{ conname: string; def: string }[]>`
      SELECT c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      WHERE c.conname IN ('stock_receipt_lines_lot_fkey', 'stock_lot_allocations_lot_fkey')
      ORDER BY c.conname`;

    // Read from the catalogue rather than from the migration file: this is the shape the running database enforces, which is the thing a recall depends on.
    expect(rows.map((row) => row.conname)).toEqual(['stock_lot_allocations_lot_fkey', 'stock_receipt_lines_lot_fkey']);
    for (const row of rows) {
      expect(row.def).toContain('FOREIGN KEY (organization_id, book_id, item_id, lot_id)');
      expect(row.def).toContain('REFERENCES accounting_stock_lots(organization_id, book_id, item_id, id)');
    }
  });
});

describe('a lot belongs to its item, not only to its clinic (079 WP-16 T103-01)', () => {
  it('refuses a receipt line that names another item\'s lot, in the same clinic and book', async () => {
    const c = await clinic('Lots item axis receipt clinic');
    await c.receive('5000', 'R-1');
    const otherItem = await c.newItem('MASK-M');
    const theirLot = await c.newLot('SUP-LOT-B', '2027-06-30', otherItem.id);
    const line = await c.receiptLine();

    // A receipt line is written once: a trigger refuses every UPDATE and every DELETE on the table ("Accounting cost source records are immutable",
    // 20261205150000), so the item axis is enforced where the row is created and nowhere else. This is a second line on the same receipt, of this item,
    // naming that lot - same clinic, same book, only the item differs - and it cannot be stored. Without the item in the key it would be, and a recall
    // joining lots to lines would answer with a product that was never in the batch. The numbers are copied from the stored line so that nothing but the
    // lot link can be what refuses it.
    await refusedBy(() => asClinic(c.organization.id, (tx) => tx.accountingStockReceiptLine.create({ data: {
      organization_id: c.organization.id, book_id: c.book.id, receipt_id: line.receipt_id, item_id: c.item.id, line_number: 99,
      quantity_milli: line.quantity_milli, unit_cost_minor: line.unit_cost_minor, value_minor: line.value_minor, lot_id: theirLot.id } })),
      'stock_receipt_lines_lot_fkey');

    // The stored line is untouched: it was never the row under test, and a refused insert leaves nothing behind.
    expect(await prisma.accountingStockReceiptLine.count({ where: { organization_id: c.organization.id } })).toBe(1);
    expect((await c.receiptLine()).lot_id).toBeNull();
  });

  it('refuses a shelf lot detail that names another item\'s lot', async () => {
    const c = await clinic('Lots item axis shelf clinic');
    await c.receive('5000', 'R-1');
    const otherItem = await c.newItem('MASK-M');
    const theirLot = await c.newLot('SUP-LOT-C', '2027-06-30', otherItem.id);

    // The shelf allocation is this item's and the lot is another item's; the foreign key is what refuses it, not the service remembering to check.
    await refusedBy(() => asClinic(c.organization.id, (tx) => tx.accountingStockLotAllocation.create({ data: {
      organization_id: c.organization.id, book_id: c.book.id, item_id: c.item.id, branch_id: c.branch.id,
      storage_location_id: c.shelf.id, lot_id: theirLot.id, quantity_milli: 1000n } })), 'stock_lot_allocations_lot_fkey');
    expect(await prisma.accountingStockLotAllocation.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });
});

describe('issuing stock is untouched by the schema (079 WP-16 T103-01)', () => {
  it('consumes untracked stock exactly as before and writes no lot detail', async () => {
    const c = await clinic('Lots issue clinic');
    await c.receive('5000', 'R-1');

    await c.move('consumption', '2000');

    const balance = await prisma.accountingStockBalance.findFirstOrThrow({ where: { organization_id: c.organization.id, item_id: c.item.id } });
    expect(balance.quantity_milli).toBe(3_000n);
    // Nothing claims a lot, so the shelf's lot detail is empty and the quantity it does not account for is the untracked stock.
    expect(await prisma.accountingStockLotAllocation.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });
});
