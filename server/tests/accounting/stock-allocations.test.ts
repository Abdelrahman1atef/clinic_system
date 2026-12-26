import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, reconcileStockAllocations } from '../../src/modules/accounting/costs.service';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T100-02 (G58, FR-061, INV-01): a location's stock is a view of the branch balance, never a second balance that can drift.
 *
 * The invariant is arithmetic: for each branch balance, the allocations under it add up to that balance's quantity. The valuation is not part of
 * the sum because an allocation carries none - it cannot disagree with the balance about money, only about where the quantity sits.
 *
 * The allocation rows are written here with `prisma` rather than through a service, and that is not a shortcut: T101 owns the writes, this task
 * owns the model and the query that proves the writes come out even. A test that could only produce a balanced state by calling the code under
 * test would prove nothing about the arithmetic.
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
    email: `${name.replace(/\s+/g, '-').toLowerCase()}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  return { organization, branch, owner };
};

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

/** A clinic with a book, one item, one branch holding `quantity_milli` of it, and two shelves to spread it over. */
const stockedClinic = async (name: string, quantity_milli: string) => {
  const { organization, branch, owner } = await makeClinic(name);
  const actor = { id: owner.id, organization_id: organization.id };
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  await asClinic(organization.id, (tx) => receiveStock(tx, {
    organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${item.id}`,
    body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'R-1', received_on: '2026-12-01',
      lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500' }] },
  }));
  // Through the real service, inside the clinic's own request context: the warehouse module reads with the application client, so a call without
  // the organisation set is answered `branch_not_found` rather than by the branch it was given.
  const warehouseRow = await asClinic(organization.id, () => warehouse.create({ branch_id: branch.id, code: 'MAIN', name: 'Main store' }, actor, meta));
  const shelf = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: warehouseRow.id, code: 'A1', name: 'Aisle 1' }, actor, meta));
  const second = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: warehouseRow.id, code: 'A2', name: 'Aisle 2' }, actor, meta));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });
  const allocate = (storage_location_id: string, quantity_milli: bigint) => prisma.accountingStockAllocation.create({
    data: { organization_id: organization.id, book_id: book.id, item_id: item.id, branch_id: branch.id, storage_location_id, quantity_milli },
  });
  return { organization, branch, owner, item, book, shelf, second, allocate };
};

describe('the allocation detail against the branch balance (079 WP-16 T100-02)', () => {
  it('reconciles when the allocations under a balance add up to it', async () => {
    const clinic = await stockedClinic('Allocation balanced clinic', '5000');
    await clinic.allocate(clinic.shelf.id, 3000n);
    await clinic.allocate(clinic.second.id, 2000n);

    const report = await asClinic(clinic.organization.id, (tx) => reconcileStockAllocations(tx, clinic.organization.id));

    expect(report).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('reports a difference with the rows named, and writes no adjusting row', async () => {
    const clinic = await stockedClinic('Allocation short clinic', '5000');
    await clinic.allocate(clinic.shelf.id, 4000n);
    const before = await prisma.accountingStockAllocation.count({ where: { organization_id: clinic.organization.id } });

    const report = await asClinic(clinic.organization.id, (tx) => reconcileStockAllocations(tx, clinic.organization.id));

    expect(report.checked).toBe(1);
    expect(report.balanced).toBe(0);
    expect(report.differences).toEqual([{
      item_id: clinic.item.id, branch_id: clinic.branch.id,
      balance_milli: '5000', allocated_milli: '4000', difference_milli: '1000',
    }]);
    // The finding is the report. A row written to make the sum come out would be the cover-up this query exists to catch.
    expect(await prisma.accountingStockAllocation.count({ where: { organization_id: clinic.organization.id } })).toBe(before);
  });

  it('counts stock that was received and never put on a shelf as a difference, not as balanced', async () => {
    const clinic = await stockedClinic('Allocation unplaced clinic', '2500');

    const report = await asClinic(clinic.organization.id, (tx) => reconcileStockAllocations(tx, clinic.organization.id));

    expect(report).toEqual({ checked: 1, balanced: 0, differences: [{
      item_id: clinic.item.id, branch_id: clinic.branch.id,
      balance_milli: '2500', allocated_milli: '0', difference_milli: '2500',
    }] });
  });

  it('is scoped to the caller\'s clinic: another clinic\'s allocations are not in its report', async () => {
    const mine = await stockedClinic('Allocation scoped clinic', '1000');
    const other = await stockedClinic('Allocation other clinic', '9000');
    await other.allocate(other.shelf.id, 9000n);

    const report = await asClinic(mine.organization.id, (tx) => reconcileStockAllocations(tx, mine.organization.id));

    expect(report.checked).toBe(1);
    expect(report.differences.map((row) => row.item_id)).toEqual([mine.item.id]);
  });
});
