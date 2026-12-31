import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, listStockBalances, receiveStock, recordStockMovement } from '../../src/modules/accounting/costs.service';
import { availabilityOf, releaseHold } from '../../src/modules/accounting/stock-availability';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T102-02 (#1050, G59, FR-063, INV-03): quarantined stock cannot be consumed, counted as available, or valued as if it were.
 *
 * T102-01 landed the hold and the receipt that places one, and left the second fact unread: the balance read answered with the quantity as though
 * nothing were held, and the movement path refused only what the clinic did not have. This is that read and that refusal, from one derivation -
 * `available = balance - open holds` - answered by the balance read and enforced by every movement that takes quantity out of a branch.
 *
 * Valuation is deliberately unchanged: held stock is still owned, so its value stays on the balance (master §14.2). What changes is what may be
 * issued, not what it is worth. A write-down is therefore still allowed over held stock, because it moves value and not quantity: it can neither make
 * held stock available nor be the way around a hold.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const meta = { ip_address: '127.0.0.1', user_agent: 'test' };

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

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

/** A clinic with a book, one item, a supplier, two shelves and a second branch to transfer into. */
const clinic = async (name: string) => {
  const { organization, branch, owner } = await makeClinic(name);
  const actor = { id: owner.id, organization_id: organization.id };
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  const store = await asClinic(organization.id, () => warehouse.create({ branch_id: branch.id, code: 'MAIN', name: 'Main store' }, actor, meta));
  const shelf = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'A1', name: 'Aisle 1' }, actor, meta));
  const second = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'A2', name: 'Aisle 2' }, actor, meta));
  const otherBranch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Second', code: 'SECOND' } });
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

  /** A receipt that may arrive held for inspection, which is the only way this release writes a hold. */
  const receive = (quantity_milli: string, key: string, inspection = false, unit_cost_minor = '1500') => asClinic(organization.id, (tx) =>
    receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: '2026-12-01',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor, ...(inspection ? { inspection: true } : {}) }] },
    }));
  const move = (kind: 'consumption' | 'transfer' | 'write_down', quantity_milli: string, extra: { target_branch_id?: string } = {}) =>
    asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${kind}-${quantity_milli}-${randomUUID()}`,
      body: { branch_id: branch.id, movement_kind: kind, effective_day: '2026-12-02', reason: 'T102-02 quarantine', ...extra,
        lines: [{ item_id: item.id, quantity_milli }] },
    }));
  const balances = () => asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));
  const availability = () => asClinic(organization.id, (tx) =>
    availabilityOf(tx, { organizationId: organization.id, bookId: book.id, itemId: item.id, branchId: branch.id }));
  const openHold = () => prisma.accountingStockHold.findFirstOrThrow({ where: { organization_id: organization.id, book_id: book.id,
    item_id: item.id, released_at: null } });
  const release = async () => {
    const hold = await openHold();
    return asClinic(organization.id, (tx) => releaseHold(tx, { organizationId: organization.id, holdId: hold.id, actorId: owner.id }));
  };
  const balanceRow = async () => prisma.accountingStockBalance.findUniqueOrThrow({
    where: { organization_id_book_id_item_id_branch_id: { organization_id: organization.id, book_id: book.id, item_id: item.id, branch_id: branch.id } },
    select: { quantity_milli: true, value_minor: true },
  });

  return { organization, branch, owner, item, supplier, shelf, second, otherBranch, book,
    receive, move, balances, availability, openHold, release, balanceRow };
};

describe('the balance read says what is held (079 WP-16 T102-02)', () => {
  it('reports the held quantity and the available quantity beside the quantity the clinic holds', async () => {
    const c = await clinic('Quarantine read clinic');
    await c.receive('5000', 'R-1', true);

    const row = (await c.balances()).find((balance) => balance.item_id === c.item.id);

    // The quantity keeps its meaning: the clinic holds 5000. What is new is the second and third figure, and they are the same subtraction the
    // availability read makes - not a second opinion about the same stock.
    expect(row).toMatchObject({ quantity_milli: '5000', held_milli: '5000', available_milli: '0', value_minor: '7500' });
    expect(await c.availability()).toEqual({ balance_milli: 5_000n, held_milli: 5_000n, available_milli: 0n });
  });

  it('reports nothing held for a balance no hold claims', async () => {
    const c = await clinic('Quarantine read clear clinic');
    await c.receive('4000', 'R-1');

    const row = (await c.balances()).find((balance) => balance.item_id === c.item.id);

    expect(row).toMatchObject({ quantity_milli: '4000', held_milli: '0', available_milli: '4000' });
  });
});

describe('held stock cannot be consumed (079 WP-16 T102-02)', () => {
  it('refuses a consumption of held stock, names the holds, and moves nothing', async () => {
    const c = await clinic('Quarantine refusal clinic');
    await c.receive('5000', 'R-1', true);
    const hold = await c.openHold();
    const before = await c.balanceRow();

    await expect(c.move('consumption', '1000')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_held',
      details: {
        requested_milli: '1000', available_milli: '0', held_milli: '5000',
        holds: [{ id: hold.id, storage_location_id: hold.storage_location_id, reason_code: 'inspection', quantity_milli: '5000' }],
      } });

    // A refusal that had already moved stock would be worse than no refusal: the balance, the shelf and the movement list are all untouched.
    expect(await c.balanceRow()).toEqual(before);
    expect(await prisma.accountingStockMovement.count({ where: { organization_id: c.organization.id } })).toBe(0);
    expect(await prisma.accountingStockAllocation.findFirstOrThrow({ where: { organization_id: c.organization.id, item_id: c.item.id,
      storage_location_id: hold.storage_location_id }, select: { quantity_milli: true } })).toEqual({ quantity_milli: 5_000n });
  });

  it('lets the read and the refusal agree: exactly what is available passes, one milli more does not', async () => {
    const c = await clinic('Quarantine threshold clinic');
    await c.receive('5000', 'R-1', true);
    await c.receive('3000', 'R-2');
    // 8000 on the shelf, 5000 of it held: the read says 3000 available, and the movement path has to draw the line in the same place.
    expect(await c.availability()).toEqual({ balance_milli: 8_000n, held_milli: 5_000n, available_milli: 3_000n });

    await c.move('consumption', '3000');

    expect(await c.balanceRow()).toMatchObject({ quantity_milli: 5_000n });
    await expect(c.move('consumption', '1')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_held',
      details: { requested_milli: '1', available_milli: '0', held_milli: '5000' } });
  });

  it('refuses a transfer that would take held stock out of the branch', async () => {
    const c = await clinic('Quarantine transfer clinic');
    await c.receive('5000', 'R-1', true);

    await expect(c.move('transfer', '1000', { target_branch_id: c.otherBranch.id }))
      .rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_held' });

    // Nothing left the branch and nothing arrived in the other one.
    expect(await c.balanceRow()).toMatchObject({ quantity_milli: 5_000n });
    expect(await prisma.accountingStockBalance.count({ where: { organization_id: c.organization.id, branch_id: c.otherBranch.id } })).toBe(0);
  });

  it('still answers stock_insufficient when the clinic does not hold the quantity at all', async () => {
    const c = await clinic('Quarantine insufficient clinic');
    await c.receive('5000', 'R-1');

    // Two different refusals on purpose: 6000 is not in the building, while 1000 of a held 5000 is on the shelf and waiting for somebody to look at it.
    await expect(c.move('consumption', '6000')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_insufficient' });
  });

  it('makes the whole quantity issuable once the hold is released', async () => {
    const c = await clinic('Quarantine release clinic');
    await c.receive('5000', 'R-1', true);
    await expect(c.move('consumption', '5000')).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_held' });

    await c.release();

    // The same request the refusal answered, now accepted: the release is the only thing that changed, and it moved no stock.
    await c.move('consumption', '5000');
    expect(await c.balanceRow()).toMatchObject({ quantity_milli: 0n });
    expect(await c.availability()).toEqual({ balance_milli: 0n, held_milli: 0n, available_milli: 0n });
  });
});

describe('valuation is left where it was (079 WP-16 T102-02)', () => {
  it('allows a write-down over held stock and leaves the stock held', async () => {
    const c = await clinic('Quarantine write-down clinic');
    await c.receive('5000', 'R-1', true, '1500');
    expect(await c.balanceRow()).toEqual({ quantity_milli: 5_000n, value_minor: 7_500n });

    await c.move('write_down', '2000');

    // The value fell by the cost of 2000 and the quantity did not move; the hold still claims the same 5000, so nothing became available.
    expect(await c.balanceRow()).toEqual({ quantity_milli: 5_000n, value_minor: 4_500n });
    expect(await c.availability()).toEqual({ balance_milli: 5_000n, held_milli: 5_000n, available_milli: 0n });
  });
});
