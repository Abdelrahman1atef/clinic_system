import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, type SeededContext } from '../setup/auth';
import { availabilityOf } from '../../src/modules/accounting/stock-availability';
import { reconcileStockAllocations } from '../../src/modules/accounting/costs.service';

/**
 * 079 WP-16 T102-01 (#870): the availability read itself, against a real database.
 *
 * What is proven: available is the balance minus the open holds and nothing else; a released hold stops counting the moment it is released; a hold larger
 * than the balance answers with a negative number rather than being clamped to zero, so the disagreement stays visible; and the reconciliation reports that
 * row - named, with how much of the hold the balance cannot account for - so a period close cannot pass on it. What is not proven here: that a receipt
 * places the hold (that is the receipt path, on the next branch).
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Holds ${email}`, email, phone: '+966500000888' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: branch.id, roles };
};

const seedBook = async (org: SeededContext) => (await prisma.accountingBook.create({
  data: { organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
    cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average' },
  select: { id: true },
})).id;

/** An item, its branch balance, and the shelf the holds will name. */
const seedStock = async (org: SeededContext, bookId: string, tag: string, quantityMilli: bigint) => {
  const item = await prisma.accountingStockItem.create({
    data: { organization_id: org.organizationId, book_id: bookId, sku: `HOLD-${tag}`, name: 'Gloves M', unit: 'box' }, select: { id: true },
  });
  await prisma.accountingStockBalance.create({
    data: { organization_id: org.organizationId, book_id: bookId, item_id: item.id, branch_id: org.branchId, quantity_milli: quantityMilli, value_minor: 0n },
  });
  const warehouse = await prisma.warehouse.create({
    data: { organization_id: org.organizationId, branch_id: org.branchId, code: `WH-${tag}`, name: 'Store', is_default: true }, select: { id: true },
  });
  const location = await prisma.storageLocation.create({
    data: { organization_id: org.organizationId, warehouse_id: warehouse.id, code: `SHELF-${tag}`, name: 'Shelf', is_default: true }, select: { id: true },
  });
  return { itemId: item.id, locationId: location.id };
};

const placeHoldRow = async (org: SeededContext, bookId: string, stock: { itemId: string; locationId: string }, quantityMilli: bigint,
  reason: string, released: boolean) => prisma.accountingStockHold.create({
  data: { organization_id: org.organizationId, book_id: bookId, item_id: stock.itemId, branch_id: org.branchId, storage_location_id: stock.locationId,
    reason_code: reason, quantity_milli: quantityMilli, placed_by: org.userId,
    ...(released ? { released_at: new Date(), released_by: org.userId } : {}) },
});

beforeEach(resetDb);
afterAll(disconnectDb);

it('a balance with no holds is all available, and the read says so in one answer', async () => {
  const org = await seedClinic('holds-none@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'A', 10_000n);
  const availability = await availabilityOf(prisma, { organizationId: org.organizationId, bookId, itemId: stock.itemId, branchId: org.branchId });
  expect(availability).toEqual({ balance_milli: 10_000n, held_milli: 0n, available_milli: 10_000n });
});

it('open holds come off the balance, a released hold does not', async () => {
  const org = await seedClinic('holds-open@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'B', 10_000n);
  await placeHoldRow(org, bookId, stock, 3_000n, 'inspection', false);
  await placeHoldRow(org, bookId, stock, 4_000n, 'inspection', false);
  // Released: it stopped reducing availability when it was released, and it stays as history rather than being deleted.
  await placeHoldRow(org, bookId, stock, 9_000n, 'inspection', true);
  const availability = await availabilityOf(prisma, { organizationId: org.organizationId, bookId, itemId: stock.itemId, branchId: org.branchId });
  expect(availability).toEqual({ balance_milli: 10_000n, held_milli: 7_000n, available_milli: 3_000n });
});

it('a hold larger than the balance answers with the difference, not with zero', async () => {
  const org = await seedClinic('holds-over@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'C', 1_000n);
  await placeHoldRow(org, bookId, stock, 2_500n, 'inspection', false);
  const availability = await availabilityOf(prisma, { organizationId: org.organizationId, bookId, itemId: stock.itemId, branchId: org.branchId });
  expect(availability).toEqual({ balance_milli: 1_000n, held_milli: 2_500n, available_milli: -1_500n });
});

it('the reconciliation names a row held above its balance, and a close cannot pass on it', async () => {
  const org = await seedClinic('holds-reconcile@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'D', 1_000n);
  // The shelves agree with the balance, so the only finding is the hold - which is exactly the case the earlier check could not see.
  await prisma.accountingStockAllocation.create({ data: { organization_id: org.organizationId, book_id: bookId, item_id: stock.itemId,
    branch_id: org.branchId, storage_location_id: stock.locationId, quantity_milli: 1_000n } });
  await placeHoldRow(org, bookId, stock, 2_500n, 'inspection', false);
  const report = await reconcileStockAllocations(prisma, org.organizationId);
  expect(report.differences).toHaveLength(1);
  expect(report.differences[0]).toEqual({
    item_id: stock.itemId, branch_id: org.branchId, balance_milli: '1000', allocated_milli: '1000', held_milli: '2500',
    difference_milli: '0', excess_held_milli: '1500', finding: 'over_held',
  });
  expect(report.balanced).toBe(0);
});

it('a released hold above the balance is not a finding, because it is history', async () => {
  const org = await seedClinic('holds-released@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'F', 1_000n);
  await prisma.accountingStockAllocation.create({ data: { organization_id: org.organizationId, book_id: bookId, item_id: stock.itemId,
    branch_id: org.branchId, storage_location_id: stock.locationId, quantity_milli: 1_000n } });
  // Released above the balance: the same shape as the case above, except the hold was let go - so the query's released_at filter is what this proves.
  await placeHoldRow(org, bookId, stock, 2_500n, 'inspection', true);
  const report = await reconcileStockAllocations(prisma, org.organizationId);
  expect(report.differences).toEqual([]);
  expect(report.balanced).toBe(1);
});

it('the same shelves and a hold inside the balance are not a difference', async () => {
  const org = await seedClinic('holds-clean@clinic.test');
  const bookId = await seedBook(org);
  const stock = await seedStock(org, bookId, 'E', 4_000n);
  await prisma.accountingStockAllocation.create({ data: { organization_id: org.organizationId, book_id: bookId, item_id: stock.itemId,
    branch_id: org.branchId, storage_location_id: stock.locationId, quantity_milli: 4_000n } });
  await placeHoldRow(org, bookId, stock, 1_000n, 'inspection', false);
  const report = await reconcileStockAllocations(prisma, org.organizationId);
  expect(report.differences).toEqual([]);
  expect(report.balanced).toBe(1);
});
