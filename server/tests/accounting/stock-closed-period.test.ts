import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { TEST_DATABASE_URL } from '../setup/env';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { publishAccountingPeriod } from '../../src/modules/accounting/period-close.service';
import { reconcileClosedPeriodStock, reconcileClosedPeriods } from '../../src/modules/accounting/stock-closed-period.service';

/**
 * 079 WP-15 T122-03 (G70 FR-061, INV-09): stock that moves inside a closed period is recorded as historical and reconciled, never reopened.
 *
 * What is proven: a movement dated inside a published month and written after that month was published is named against the revision the period was closed
 * at, with the value it moved; the period is not reopened, no journal is written into it, and nothing is adjusted; each closed period is reported on its
 * own; and the reconciliation holds the period shared, so the publish that closes it cannot interleave.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Closed ${email}`, email, phone: '+966500000005' } });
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

const inOrg = <T,>(organizationId: string, work: (tx: Parameters<Parameters<typeof withRequestOrganization>[1]>[0]) => Promise<T>) =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const seedBook = async (org: SeededContext, email: string) => {
  const book = await prisma.accountingBook.create({
    data: {
      organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
      cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average',
    },
    select: { id: true },
  });
  const item = await prisma.accountingStockItem.create({
    data: { organization_id: org.organizationId, book_id: book.id, sku: `GLOVE-${email}`, name: 'Gloves M', unit: 'box' }, select: { id: true },
  });
  await prisma.accountingStockBalance.create({
    data: { organization_id: org.organizationId, book_id: book.id, item_id: item.id, branch_id: org.branchId, quantity_milli: 50_000n, value_minor: 100_000n },
  });
  // 079 WP-16 T101-02: every stock write names the shelf it touched (#853), so the fixture places its stock too. A balance with no allocation is a state the
  // product no longer produces, and the close now refuses on it - which is the point of the reconciliation, not a reason to weaken it here.
  const warehouse = await prisma.warehouse.create({
    data: { organization_id: org.organizationId, branch_id: org.branchId, code: `WH-${email.slice(0, 20)}`, name: 'Fixture warehouse' }, select: { id: true },
  });
  const shelf = await prisma.storageLocation.create({
    data: { organization_id: org.organizationId, warehouse_id: warehouse.id, code: 'F1', name: 'Fixture shelf' }, select: { id: true },
  });
  await prisma.accountingStockAllocation.create({
    data: { organization_id: org.organizationId, book_id: book.id, item_id: item.id, branch_id: org.branchId, storage_location_id: shelf.id, quantity_milli: 50_000n },
  });
  return { bookId: book.id, itemId: item.id };
};

const openPeriod = async (org: SeededContext, bookId: string, month: string) =>
  prisma.accountingPeriod.create({
    data: { organization_id: org.organizationId, book_id: bookId, start_day: new Date(`${month}T00:00:00.000Z`) },
    select: { id: true },
  });

const closePeriod = async (org: SeededContext, bookId: string, month: string) =>
  inOrg(org.organizationId, (tx) => publishAccountingPeriod(tx, { organizationId: org.organizationId, bookId, start: month, actorId: org.userId }));

const recordMovement = async (org: SeededContext, bookId: string, itemId: string, input: { key: string; effectiveDay: string; quantityMilli: bigint; valueMinor: bigint }) => {
  const movement = await prisma.accountingStockMovement.create({
    data: {
      organization_id: org.organizationId, book_id: bookId, branch_id: org.branchId, movement_kind: 'consumption', reason: 'counted after the close',
      effective_day: new Date(`${input.effectiveDay}T00:00:00.000Z`), actor_id: org.userId, idempotency_key: input.key, request_hash: 'c'.repeat(64),
    },
    select: { id: true },
  });
  await prisma.accountingStockMovementLine.create({
    data: {
      organization_id: org.organizationId, book_id: bookId, movement_id: movement.id, item_id: itemId, line_number: 1,
      quantity_milli: input.quantityMilli, value_minor: input.valueMinor,
    },
  });
  return movement.id;
};

describe('stock inside a closed period (T122-03)', () => {
  let clean: SeededContext;
  let cleanBookId: string;
  let late: SeededContext;
  let lateBookId: string;
  let lateItemId: string;
  let januaryMovementId: string;

  beforeAll(async () => {
    await resetDb();

    // A clinic whose January was closed with nothing recorded after it: the period still describes the stock the book holds.
    clean = await seedClinic('closed-clean@test.clinic');
    cleanBookId = (await seedBook(clean, 'clean')).bookId;
    await openPeriod(clean, cleanBookId, '2026-01-01');
    await closePeriod(clean, cleanBookId, '2026-01-01');

    // A clinic that kept counting after its January and February were closed.
    late = await seedClinic('closed-late@test.clinic');
    const lateBook = await seedBook(late, 'late');
    lateBookId = lateBook.bookId;
    lateItemId = lateBook.itemId;
    await openPeriod(late, lateBookId, '2026-01-01');
    // Recorded before January was closed, so it is part of what the period was closed on: reporting it again would be a difference the accountant already
    // accounted for. This is the row the cutoff has to exclude, and the reason the cutoff rather than "today" is the line.
    await recordMovement(late, lateBookId, lateItemId, { key: 'before-january-close', effectiveDay: '2026-01-20', quantityMilli: 7_000n, valueMinor: 14_000n });
    await closePeriod(late, lateBookId, '2026-01-01');
    await openPeriod(late, lateBookId, '2026-02-01');
    await closePeriod(late, lateBookId, '2026-02-01');

    januaryMovementId = await recordMovement(late, lateBookId, lateItemId, { key: 'late-january', effectiveDay: '2026-01-15', quantityMilli: 3_000n, valueMinor: 6_000n });
    await recordMovement(late, lateBookId, lateItemId, { key: 'late-february', effectiveDay: '2026-02-10', quantityMilli: 1_000n, valueMinor: 2_000n });
    // And one dated in a month that was never opened, which no closed period may claim.
    await recordMovement(late, lateBookId, lateItemId, { key: 'open-march', effectiveDay: '2026-03-02', quantityMilli: 500n, valueMinor: 1_000n });
  });
  afterAll(disconnectDb);

  it('reports no difference for a period that was closed with nothing recorded after it', async () => {
    const report = await inOrg(clean.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: clean.organizationId, bookId: cleanBookId, periodStart: '2026-01-01' }));
    expect(report.blocked).toBe(false);
    expect(report.blocker).toBeNull();
    expect(report.historical).toEqual([]);
    expect(report.historicalQuantityMilli).toBe('0');
    expect(report.historicalValueMinor).toBe('0');
    expect(report.publicationRevision).toBe(1);
  });

  it('names the movement recorded after the close, with the value it moved, against the revision the period was closed at', async () => {
    const report = await inOrg(late.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: late.organizationId, bookId: lateBookId, periodStart: '2026-01-01' }));
    expect(report.blocked).toBe(true);
    expect(report.historical).toHaveLength(1);
    // The movement recorded before the close is not in the report: the cutoff is what decides, not the month alone.
    expect(report.historical.map((row) => row.effectiveDay)).toEqual(['2026-01-15']);
    expect(report.historical[0]).toMatchObject({
      movementId: januaryMovementId, movementKind: 'consumption', effectiveDay: '2026-01-15', quantityMilli: '3000', valueMinor: '6000',
    });
    expect(report.historicalQuantityMilli).toBe('3000');
    expect(report.historicalValueMinor).toBe('6000');
    // The blocker says what to do about it and names the figures, because it is read by the person deciding, not by a parser.
    expect(report.blocker).toContain('revision 1');
    expect(report.blocker).toContain('6000');
    // The period reported no journals when it was closed, and the late movement did not add one.
    expect(report.journalCount).toBe(0);
  });

  it('reports each closed period on its own, so a difference cannot hide in a month nobody opened', async () => {
    const reports = await inOrg(late.organizationId, (tx) => reconcileClosedPeriods(tx, { organizationId: late.organizationId, bookId: lateBookId }));
    expect(reports.map((report) => report.monthStart)).toEqual(['2026-01-01', '2026-02-01']);
    expect(reports.map((report) => report.historical.map((row) => row.effectiveDay))).toEqual([['2026-01-15'], ['2026-02-10']]);
    expect(reports.map((report) => report.historicalValueMinor)).toEqual(['6000', '2000']);
    // The March movement belongs to no closed period, so neither report claims it.
    expect(reports.flatMap((report) => report.historical.map((row) => row.effectiveDay))).not.toContain('2026-03-02');
  });

  it('records the movement as historical and neither reopens the period nor adjusts it', async () => {
    await inOrg(late.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: late.organizationId, bookId: lateBookId, periodStart: '2026-01-01' }));
    const period = await prisma.accountingPeriod.findFirst({
      where: { organization_id: late.organizationId, book_id: lateBookId, start_day: new Date('2026-01-01T00:00:00.000Z') },
      select: { id: true, status: true },
    });
    expect(period!.status).toBe('published');
    // Nothing reopened it, and no second publication was taken to make the figures agree.
    expect(await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM accounting_period_reopens
      WHERE organization_id = ${late.organizationId}::uuid AND period_id = ${period!.id}::uuid`).toEqual([{ count: 0n }]);
    expect(await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM accounting_period_publications
      WHERE organization_id = ${late.organizationId}::uuid AND period_id = ${period!.id}::uuid`).toEqual([{ count: 1n }]);
    // And no journal was written into the closed period to absorb the difference.
    expect(await prisma.accountingJournal.count({
      where: { organization_id: late.organizationId, book_id: lateBookId, effective_day: { gte: new Date('2026-01-01T00:00:00.000Z'), lt: new Date('2026-02-01T00:00:00.000Z') } },
    })).toBe(0);
    // The movement kept the day the clinic dated it: it was recorded, not moved forward.
    const movement = await prisma.accountingStockMovement.findFirst({ where: { organization_id: late.organizationId, id: januaryMovementId }, select: { effective_day: true } });
    expect(movement!.effective_day.toISOString().slice(0, 10)).toBe('2026-01-15');
  });

  it('refuses an open period, a period with no publication, and a month with no period at all', async () => {
    const open = await openPeriod(late, lateBookId, '2026-04-01');
    // The key, not only the status: an open period and a published period with no publication both answer 409, and a case that only read the status would pass
    // whichever refusal fired.
    await expect(
      inOrg(late.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: late.organizationId, bookId: lateBookId, periodStart: '2026-04-01' }))
    ).rejects.toMatchObject({ status: 409, messageKey: 'accounting.period_not_published' });
    // A period marked published with no publication row behind it: there is no revision to reconcile against, and saying "no difference" would be an answer
    // to a question nobody asked.
    await prisma.accountingPeriod.create({
      data: { organization_id: late.organizationId, book_id: lateBookId, start_day: new Date('2026-05-01T00:00:00.000Z'), status: 'published' },
    });
    await expect(
      inOrg(late.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: late.organizationId, bookId: lateBookId, periodStart: '2026-05-01' }))
    ).rejects.toMatchObject({ status: 409, messageKey: 'accounting.period_publication_missing' });
    await expect(
      inOrg(late.organizationId, (tx) => reconcileClosedPeriodStock(tx, { organizationId: late.organizationId, bookId: lateBookId, periodStart: '2026-06-01' }))
    ).rejects.toMatchObject({ status: 404, messageKey: 'accounting.period_not_found' });
    expect(open.id).toBeTruthy();
  });

  it('holds the period shared while it reconciles, so the publish that closes it cannot interleave', async () => {
    const key = `accounting-period:${cleanBookId}:2026-01-01`;
    // A second connection: the exclusive attempt has to come from another session to mean anything.
    const other = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    try {
      const during = await prisma.$transaction(async (tx) => {
        await reconcileClosedPeriodStock(tx, { organizationId: clean.organizationId, bookId: cleanBookId, periodStart: '2026-01-01' });
        const [row] = await other.$queryRaw<Array<{ free: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS free`;
        return row.free;
      });
      expect(during).toBe(false);
      const [after] = await other.$queryRaw<Array<{ free: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS free`;
      expect(after.free).toBe(true);
    } finally {
      await other.$disconnect();
    }
  });
});
