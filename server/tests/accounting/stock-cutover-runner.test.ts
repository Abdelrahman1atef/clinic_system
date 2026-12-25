import bcrypt from 'bcryptjs';
import { Prisma, PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { TEST_DATABASE_URL } from '../setup/env';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { generateStockMapping } from '../../src/modules/accounting/stock-cutover-mapping.service';
import { openLocalBook } from '../../src/modules/accounting/local-book.service';
import { prepareBookSetup } from '../../src/modules/accounting/book-setup.service';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';
import { requireStockCutover, runStockCutover } from '../../src/modules/accounting/stock-cutover-runner.service';
import { comparisonOf, parseArgs, runCutoverForOrganization } from '../../src/cli/cutover-run';
import { prepareCutoverFixture } from '../../src/cli/cutover-drill-fixture';

/**
 * 079 WP-15 T122-04 (G70 FR-061, INV-09, INV-12): the cutover runner - once per organisation, resuming without duplicating, refusing rather than
 * half-applying.
 *
 * What is proven: a completed run is not repeated and answers with itself; a refusal writes the refusal and nothing else, and the same organisation then
 * completes once the blockers are gone; an interrupted run resumes from the steps it recorded and does not post a second opening; the comparison is written
 * with the before and the after; and the run holds the organisation while it works.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Runner ${email}`, email, phone: '+966500000006' } });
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

const seedBook = async (org: SeededContext) => {
  const book = await prisma.accountingBook.create({
    data: {
      organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
      cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average',
    },
    select: { id: true },
  });
  // The chart the cutover posts against, without activating the book: activating is what the cutover does.
  await inOrg(org.organizationId, (tx) => prepareBookSetup(tx, org.organizationId, org.userId, {
    cutover_day: '2026-01-01', fiscal_start_month: 1, stock_method: 'moving_average', accounts: [...STARTER_CHART],
  }));
  const item = await prisma.accountingStockItem.create({
    data: { organization_id: org.organizationId, book_id: book.id, sku: 'GLOVE-M', name: 'Gloves M', unit: 'box' }, select: { id: true },
  });
  await prisma.accountingStockBalance.create({
    data: { organization_id: org.organizationId, book_id: book.id, item_id: item.id, branch_id: org.branchId, quantity_milli: 1_000n, value_minor: 10_000n },
  });
  const supplier = await prisma.accountingSupplier.create({
    data: { organization_id: org.organizationId, book_id: book.id, code: 'SUP-1', name: 'Supplier One' }, select: { id: true },
  });
  const receipt = await prisma.accountingStockReceipt.create({
    data: {
      organization_id: org.organizationId, book_id: book.id, supplier_id: supplier.id, branch_id: org.branchId, receipt_number: 'R-1',
      received_on: new Date('2026-01-02T00:00:00.000Z'), actor_id: org.userId, idempotency_key: 'receipt-1', request_hash: 'x'.repeat(64),
    },
    select: { id: true },
  });
  const line = await prisma.accountingStockReceiptLine.create({
    data: {
      organization_id: org.organizationId, book_id: book.id, receipt_id: receipt.id, item_id: item.id, line_number: 1,
      quantity_milli: 1_000n, unit_cost_minor: 10_000n, value_minor: 10_000n,
    },
    select: { id: true },
  });
  await prisma.accountingStockLayer.create({
    data: {
      organization_id: org.organizationId, book_id: book.id, item_id: item.id, branch_id: org.branchId, receipt_line_id: line.id,
      received_on: new Date('2026-01-02T00:00:00.000Z'), original_quantity_milli: 1_000n, original_value_minor: 10_000n,
      remaining_quantity_milli: 1_000n, remaining_value_minor: 10_000n,
    },
  });
  return book.id;
};

const map = (organizationId: string, actorId: string) =>
  inOrg(organizationId, (tx) => generateStockMapping(tx, { organizationId, actorId, manifestFingerprint: 'a'.repeat(64) }));

const run = (org: SeededContext) =>
  inOrg(org.organizationId, (tx) => runStockCutover(tx, { organizationId: org.organizationId, actorId: org.userId, instant: new Date('2026-01-05T00:00:00.000Z') }));

const journalCount = (org: SeededContext, bookId: string) =>
  prisma.accountingJournal.count({ where: { organization_id: org.organizationId, book_id: bookId } });

describe('the cutover runner (T122-04)', () => {
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('runs once per organisation, and a second call answers with the run that already happened', async () => {
    const org = await seedClinic('runner-once@test.clinic');
    const bookId = await seedBook(org);
    await map(org.organizationId, org.userId);

    const first = await run(org);
    expect(first.status).toBe('completed');
    expect(first.carried).toEqual([org.branchId]);
    expect(first.comparison?.agree).toBe(true);
    expect(first.comparison?.posted).toBe(true);
    expect(first.comparison?.beforeTotalMinor).toBe('10000');
    expect(first.comparison?.afterTotalMinor).toBe('10000');
    expect(await journalCount(org, bookId)).toBe(1);

    const second = await run(org);
    expect(second.status).toBe('completed');
    expect(second.executionId).toBe(first.executionId);
    expect(second.carried).toEqual([org.branchId]);
    expect(second.comparison?.posted).toBe(true);
    // One run, one journal, one execution row: the second call read the run rather than repeating it.
    expect(await journalCount(org, bookId)).toBe(1);
    expect(await prisma.accountingStockCutoverExecution.count({ where: { organization_id: org.organizationId } })).toBe(1);
  });

  it('refuses rather than half-applies, and completes once the blockers are gone', async () => {
    const org = await seedClinic('runner-refused@test.clinic');
    const bookId = await seedBook(org);

    const refused = await run(org);
    expect(refused.status).toBe('refused');
    expect(refused.blockers.map((blocker) => blocker.reason)).toEqual(['mapping_run_missing']);
    expect(refused.mappingRunId).toBeNull();
    expect(refused.carried).toEqual([]);
    // A refusal writes the refusal and nothing else: no opening, no step, no journal.
    expect(await journalCount(org, bookId)).toBe(0);
    expect(await prisma.accountingStockCutoverStep.count({ where: { organization_id: org.organizationId } })).toBe(0);
    const row = await prisma.accountingStockCutoverExecution.findUnique({ where: { organization_id: org.organizationId }, select: { status: true, attempts: true } });
    expect(row).toMatchObject({ status: 'refused', attempts: 1 });

    await map(org.organizationId, org.userId);
    const completed = await run(org);
    expect(completed.status).toBe('completed');
    expect(completed.attempts).toBe(2);
    expect(await journalCount(org, bookId)).toBe(1);
    // And a caller that cannot proceed gets the refusal as an error, by its key rather than only by its status.
    const other = await seedClinic('runner-require@test.clinic');
    await seedBook(other);
    await expect(
      inOrg(other.organizationId, (tx) => requireStockCutover(tx, { organizationId: other.organizationId, actorId: other.userId, instant: new Date('2026-01-05T00:00:00.000Z') }))
    ).rejects.toMatchObject({ status: 409, messageKey: 'accounting.cutover_refused' });
  });

  it('leaves nothing behind when the run dies, and the retry completes exactly once', async () => {
    const org = await seedClinic('runner-atomic@test.clinic');
    const bookId = await seedBook(org);
    await map(org.organizationId, org.userId);

    // The posting, the steps and the completion are one transaction, so this is what a process death looks like from the database: all of it goes back.
    await expect(inOrg(org.organizationId, async (tx) => {
      await runStockCutover(tx, { organizationId: org.organizationId, actorId: org.userId, instant: new Date('2026-01-05T00:00:00.000Z') });
      throw new Error('the process died after the posting');
    })).rejects.toThrow('the process died after the posting');
    expect(await prisma.accountingStockCutoverExecution.count({ where: { organization_id: org.organizationId } })).toBe(0);
    expect(await prisma.accountingStockCutoverStep.count({ where: { organization_id: org.organizationId } })).toBe(0);
    expect(await journalCount(org, bookId)).toBe(0);

    // And the retry is a first attempt, not a second one: one journal, one execution.
    const retried = await run(org);
    expect(retried.status).toBe('completed');
    expect(retried.attempts).toBe(1);
    expect(await journalCount(org, bookId)).toBe(1);
    expect(await prisma.accountingStockCutoverExecution.count({ where: { organization_id: org.organizationId } })).toBe(1);
  });

  it('completes for a book the setup screen activated before the clinic took more stock', async () => {
    const org = await seedClinic('runner-activated@test.clinic');
    const bookId = await seedBook(org);
    await map(org.organizationId, org.userId);
    // Activated the ordinary way, which posts the opening from the stock at that moment: 10 000.
    await inOrg(org.organizationId, (tx) => openLocalBook(tx, { organizationId: org.organizationId, actorId: org.userId }));

    // Then the clinic takes more stock, balance and layer together, so the opening still agrees and raises no blocker. The balances now say 15 000 and the
    // posted opening says 10 000 - which is not a fault, and must not be treated as one: the comparison has to be against the source the posting path read.
    // A second receipt, not an edit: a layer's identity is immutable (`Stock layer identity is immutable`), which is what a receipt is. Balance and layers move
    // together to 15 000, so the opening still agrees and raises no blocker.
    await prisma.accountingStockBalance.updateMany({ where: { organization_id: org.organizationId, book_id: bookId }, data: { quantity_milli: 1_500n, value_minor: 15_000n } });
    const supplier = await prisma.accountingSupplier.findFirst({ where: { organization_id: org.organizationId, book_id: bookId }, select: { id: true } });
    const item = await prisma.accountingStockItem.findFirst({ where: { organization_id: org.organizationId, book_id: bookId }, select: { id: true } });
    const receipt = await prisma.accountingStockReceipt.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, supplier_id: supplier!.id, branch_id: org.branchId, receipt_number: 'R-2',
        received_on: new Date('2026-01-04T00:00:00.000Z'), actor_id: org.userId, idempotency_key: 'receipt-2', request_hash: 'y'.repeat(64),
      },
      select: { id: true },
    });
    const line = await prisma.accountingStockReceiptLine.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, receipt_id: receipt.id, item_id: item!.id, line_number: 1,
        quantity_milli: 500n, unit_cost_minor: 10_000n, value_minor: 5_000n,
      },
      select: { id: true },
    });
    await prisma.accountingStockLayer.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, item_id: item!.id, branch_id: org.branchId, receipt_line_id: line.id,
        received_on: new Date('2026-01-04T00:00:00.000Z'), original_quantity_milli: 500n, original_value_minor: 5_000n,
        remaining_quantity_milli: 500n, remaining_value_minor: 5_000n,
      },
    });

    const completed = await run(org);
    expect(completed.status).toBe('completed');
    expect(completed.comparison?.posted).toBe(false);
    expect(completed.comparison?.beforeTotalMinor).toBe('10000');
    expect(completed.comparison?.afterTotalMinor).toBe('10000');
    expect(await journalCount(org, bookId)).toBe(1);
  });

  it('runs through the CLI the drill drives, and reports the numbers without the row ids a restore re-creates', async () => {
    const org = await seedClinic('runner-cli@test.clinic');
    const bookId = await seedBook(org);
    await map(org.organizationId, org.userId);

    const run = await runCutoverForOrganization({ organizationId: org.organizationId, actorId: org.userId, map: false, mapOnly: false, instant: new Date('2026-01-05T00:00:00.000Z') });
    expect(run).not.toBeNull();
    expect(run!.status).toBe('completed');
    expect(await journalCount(org, bookId)).toBe(1);
    // The drill compares the run before the restore with the run after it, so what it compares must survive a restore: values and branch ids, never the
    // journal or execution ids, which a restore re-creates.
    const view = comparisonOf(run!);
    expect(view).toEqual({
      branches: [{ branchId: org.branchId, beforeValueMinor: '10000', afterValueMinor: '10000', agree: true }],
      beforeTotalMinor: '10000',
      afterTotalMinor: '10000',
      agree: true,
    });
    // And the CLI is argument parsing around that call: a missing flag is a usage error, not a cutover.
    expect(() => parseArgs(['--organization', org.organizationId])).toThrow(/usage/);
    expect(parseArgs(['--organization', org.organizationId, '--actor', org.userId, '--map']).map).toBe(true);
    // `--map-only` takes the evidence and stops: the drill takes its recovery point between the two.
    expect(parseArgs(['--organization', org.organizationId, '--actor', org.userId, '--map-only'])).toMatchObject({ map: true, mapOnly: true });
  });

  it('cuts a clinic over end to end from the drill fixture, through the CLI, with no book of its own to start from', async () => {
    // The drill's own path: an organisation with nothing but a branch, seeded by the fixture through the real services, then cut over by the CLI. This is
    // the whole chain the rehearsal stage runs, minus docker.
    const org = await seedClinic('runner-drill@test.clinic');
    const fixture = await prepareCutoverFixture({ organizationId: org.organizationId, actorId: org.userId, items: 3 });
    expect(fixture.items).toBe(3);
    // The fixture leaves the book un-activated and with a chart: activating is the cutover's job, not the fixture's.
    const book = await prisma.accountingBook.findUnique({ where: { organization_id: org.organizationId }, select: { id: true, activated_at: true } });
    expect(book?.activated_at).toBeNull();

    const run = await runCutoverForOrganization({ organizationId: org.organizationId, actorId: org.userId, map: true, mapOnly: false, fingerprint: 'a'.repeat(64), instant: new Date('2026-01-05T00:00:00.000Z') });
    expect(run?.status).toBe('completed');
    expect(run?.comparison?.afterTotalMinor).toBe('30000');
    expect(run?.carried).toEqual([fixture.branchId]);
    expect(await prisma.accountingJournal.count({ where: { organization_id: org.organizationId, book_id: fixture.bookId } })).toBe(1);
  });

  it('reports the same comparison for the same book and a different one for a different book, so the drill can fail', async () => {
    // The drill compares the run before a restore with the run after it as JSON, and passes only when the two are equal. A comparison that came back equal
    // whatever it was given would make that verdict decorative, so here is the same comparison over two books that differ by one item's stock.
    const seedRun = async (email: string, items: number) => {
      const org = await seedClinic(email);
      const fixture = await prepareCutoverFixture({ organizationId: org.organizationId, actorId: org.userId, items });
      const run = await runCutoverForOrganization({ organizationId: org.organizationId, actorId: org.userId, map: true, mapOnly: false, fingerprint: 'a'.repeat(64), instant: new Date('2026-01-05T00:00:00.000Z') });
      return JSON.stringify(comparisonOf(run!));
    };
    const small = await seedRun('runner-drill-small@test.clinic', 2);
    const same = await seedRun('runner-drill-same@test.clinic', 2);
    const larger = await seedRun('runner-drill-larger@test.clinic', 3);

    // Two clinics with the same book compare equal - the branch ids differ, so the comparison is equal only in the numbers it is meant to compare.
    const withoutBranch = (json: string) => JSON.stringify(JSON.parse(json), (key, value) => (key === 'branchId' ? undefined : value));
    expect(withoutBranch(same)).toBe(withoutBranch(small));
    // And one item's difference shows: the totals move, so the drill's equality check reports a difference.
    expect(withoutBranch(larger)).not.toBe(withoutBranch(small));
  });

  it('holds the organisation while it runs, so two callers cannot cut over the same book at once', async () => {
    const org = await seedClinic('runner-lock@test.clinic');
    await seedBook(org);
    await map(org.organizationId, org.userId);
    const key = `stock-cutover:${org.organizationId}`;
    const other = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    try {
      const during = await prisma.$transaction(async (tx) => {
        await runStockCutover(tx, { organizationId: org.organizationId, actorId: org.userId, instant: new Date('2026-01-05T00:00:00.000Z') });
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
