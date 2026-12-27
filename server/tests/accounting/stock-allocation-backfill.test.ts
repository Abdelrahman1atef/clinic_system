import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { backfillStockAllocations } from '../../src/cli/backfill-stock-allocations';

/**
 * 079 WP-16 (#870): the upgrade places stock that predates T101-01 on the branch's default shelf, once, and says which rows it placed.
 *
 * What is proven: a balance with no allocation is placed on the default location of its branch for its whole quantity; the run is a dry run unless it is
 * asked to apply, and a dry run writes nothing; running it twice places nothing the second time; a balance that already has an allocation is not touched,
 * so a clinic's real shelves are never overwritten by a guess; a branch with a warehouse but no shelf gets one rather than being refused; and a zero balance
 * is not a difference and is left alone. What this does not prove: that the placement matches where the stock physically is - nobody recorded that, and the
 * run report is what says so.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Backfill ${email}`, email, phone: '+966500000777' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

/** The clinic's one book. */
const seedBook = async (org: SeededContext) => {
  const book = await prisma.accountingBook.create({
    data: {
      organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
      cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average',
    },
    select: { id: true },
  });
  return book.id;
};

/** An item with a balance and no allocation - exactly the state a clinic arrives from before #853. */
const seedBalance = async (org: SeededContext, bookId: string, tag: string, quantityMilli: bigint) => {
  const item = await prisma.accountingStockItem.create({
    data: { organization_id: org.organizationId, book_id: bookId, sku: `GLOVE-${tag}`, name: 'Gloves M', unit: 'box' }, select: { id: true },
  });
  await prisma.accountingStockBalance.create({
    data: { organization_id: org.organizationId, book_id: bookId, item_id: item.id, branch_id: org.branchId, quantity_milli: quantityMilli, value_minor: 0n },
  });
  return item.id;
};

/** A book, one item and a balance with no allocation, for the cases that only need one. */
const seedUnplacedBalance = async (org: SeededContext, tag: string, quantityMilli: bigint) => {
  const bookId = await seedBook(org);
  const itemId = await seedBalance(org, bookId, tag, quantityMilli);
  return { bookId, itemId };
};

const allocationsOf = (org: SeededContext, bookId: string, itemId: string) =>
  prisma.accountingStockAllocation.findMany({
    where: { organization_id: org.organizationId, book_id: bookId, item_id: itemId, branch_id: org.branchId },
    select: { storage_location_id: true, quantity_milli: true, location: { select: { is_default: true, warehouse: { select: { branch_id: true } } } } },
  });

describe('the upgrade places stock that predates T101-01 on the default shelf (#870)', () => {
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('writes nothing on a dry run, and says how much is unplaced', async () => {
    const org = await seedClinic('backfill-dry@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'dry', 5000n);

    const report = await backfillStockAllocations(prisma, { apply: false });

    expect(report.mode).toBe('dry_run');
    expect(report.unplaced_before).toBeGreaterThanOrEqual(1);
    expect(report.placed).toBe(0);
    expect(report.unplaced_after).toBe(report.unplaced_before);
    expect(await allocationsOf(org, bookId, itemId)).toEqual([]);
  });

  it('places the whole balance on the branch default shelf, and clears the difference it exists for', async () => {
    const org = await seedClinic('backfill-apply@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'apply', 5000n);

    const report = await backfillStockAllocations(prisma, { apply: true });

    expect(report.mode).toBe('apply');
    // Its own rows, not the table: the report's global counts are shared with every other suite on this database, and a case that asserts on them is
    // testing the runner rather than the backfill (#884, the same root as #848).
    const placed = report.placements.filter((row) => row.organization_id === org.organizationId);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ book_id: bookId, item_id: itemId, branch_id: org.branchId, quantity_milli: '5000' });

    const allocations = await allocationsOf(org, bookId, itemId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].quantity_milli).toBe(5000n);
    // The shelf is the one a write would have chosen after T101-01: the branch's default location.
    expect(allocations[0].storage_location_id).toBe(placed[0].storage_location_id);
    expect(allocations[0].location.is_default).toBe(true);
    expect(allocations[0].location.warehouse.branch_id).toBe(org.branchId);
  });

  it('places nothing the second time, so a re-run after a failed upgrade is safe', async () => {
    const org = await seedClinic('backfill-again@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'again', 2500n);
    await backfillStockAllocations(prisma, { apply: true });

    const second = await backfillStockAllocations(prisma, { apply: true });

    expect(second.placements.filter((row) => row.organization_id === org.organizationId)).toEqual([]);
    expect(await allocationsOf(org, bookId, itemId)).toHaveLength(1);
  });

  it('works through more candidates than one batch, and does not stop on a batch that wrote fewer than it scanned', async () => {
    const org = await seedClinic('backfill-batches@example.com');
    const bookId = await seedBook(org);
    // Three balances in one book: a clinic has one book, so the run's batching is over items, not over clinics.
    const items = [await seedBalance(org, bookId, 'batch-a', 1000n), await seedBalance(org, bookId, 'batch-b', 2000n), await seedBalance(org, bookId, 'batch-c', 3000n)];

    // A batch size below the number of candidates, so the run has to come back for more than one pass.
    const report = await backfillStockAllocations(prisma, { apply: true, batchSize: 2 });

    expect(report.placements.filter((row) => row.organization_id === org.organizationId)).toHaveLength(3);
    for (const itemId of items) expect(await allocationsOf(org, bookId, itemId)).toHaveLength(1);
  });

  it('finishes a batch that takes longer than Prisma\'s five seconds, which is what a few hundred items take', async () => {
    const org = await seedClinic('backfill-slow@example.com');
    const bookId = await seedBook(org);
    const items = [await seedBalance(org, bookId, 'slow-a', 1000n), await seedBalance(org, bookId, 'slow-b', 2000n), await seedBalance(org, bookId, 'slow-c', 3000n)];
    // Three slow writes stand in for five hundred ordinary ones: 1,200 unplaced items ended the real run with P2028.
    await prisma.$executeRawUnsafe(`CREATE FUNCTION zz_slow_placement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.9); RETURN NEW; END $$`);
    try {
      await prisma.$executeRawUnsafe('CREATE TRIGGER zz_slow_placement BEFORE INSERT ON accounting_stock_allocations FOR EACH ROW EXECUTE FUNCTION zz_slow_placement()');
      const report = await backfillStockAllocations(prisma, { apply: true });
      expect(report.unplaced_after).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS zz_slow_placement() CASCADE');
    }
    for (const itemId of items) expect(await allocationsOf(org, bookId, itemId)).toHaveLength(1);
  }, 30_000);

  it('leaves a balance that already has an allocation exactly as it is', async () => {
    const org = await seedClinic('backfill-placed@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'placed', 4000n);
    // A clinic that has already placed part of its stock: the run must not overwrite the shelf a person chose.
    const warehouse = await prisma.warehouse.create({
      data: { organization_id: org.organizationId, branch_id: org.branchId, code: 'STORE', name: 'Store', is_default: false },
    });
    const shelf = await prisma.storageLocation.create({
      data: { organization_id: org.organizationId, warehouse_id: warehouse.id, code: 'SHELF-2', name: 'Shelf 2', is_default: false },
    });
    await prisma.accountingStockAllocation.create({
      data: { organization_id: org.organizationId, book_id: bookId, item_id: itemId, branch_id: org.branchId, storage_location_id: shelf.id, quantity_milli: 4000n },
    });

    const report = await backfillStockAllocations(prisma, { apply: true });

    expect(report.placements.filter((row) => row.organization_id === org.organizationId)).toEqual([]);
    const allocations = await allocationsOf(org, bookId, itemId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].storage_location_id).toBe(shelf.id);
  });

  it('creates the shelf for a branch that has a warehouse and none, rather than refusing the placement', async () => {
    const org = await seedClinic('backfill-noshelf@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'noshelf', 1500n);
    await prisma.warehouse.create({ data: { organization_id: org.organizationId, branch_id: org.branchId, code: 'MAIN', name: 'Main store', is_default: true } });

    await backfillStockAllocations(prisma, { apply: true });

    const allocations = await allocationsOf(org, bookId, itemId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].location.is_default).toBe(true);
    expect(allocations[0].quantity_milli).toBe(1500n);
  });

  it('leaves a zero balance alone, because it is not a difference between the shelves and the branch', async () => {
    const org = await seedClinic('backfill-zero@example.com');
    const { bookId, itemId } = await seedUnplacedBalance(org, 'zero', 0n);

    const report = await backfillStockAllocations(prisma, { apply: true });

    expect(report.placements.filter((row) => row.organization_id === org.organizationId)).toEqual([]);
    expect(await allocationsOf(org, bookId, itemId)).toEqual([]);
  });
});
