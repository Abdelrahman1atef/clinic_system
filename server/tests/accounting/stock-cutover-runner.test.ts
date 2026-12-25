import bcrypt from 'bcryptjs';
import { Prisma, PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { TEST_DATABASE_URL } from '../setup/env';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { generateStockMapping } from '../../src/modules/accounting/stock-cutover-mapping.service';
import { prepareBookSetup } from '../../src/modules/accounting/book-setup.service';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';
import { requireStockCutover, runStockCutover } from '../../src/modules/accounting/stock-cutover-runner.service';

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
    expect(first.resumed).toEqual([]);
    expect(first.comparison?.agree).toBe(true);
    expect(first.comparison?.posted).toBe(true);
    expect(first.comparison?.beforeTotalMinor).toBe('10000');
    expect(first.comparison?.afterTotalMinor).toBe('10000');
    expect(await journalCount(org, bookId)).toBe(1);

    const second = await run(org);
    expect(second.status).toBe('completed');
    expect(second.executionId).toBe(first.executionId);
    expect(second.carried).toEqual([]);
    expect(second.resumed).toEqual([org.branchId]);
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

  it('resumes an interrupted run from the steps it recorded, without posting a second opening', async () => {
    const org = await seedClinic('runner-resume@test.clinic');
    const bookId = await seedBook(org);
    await map(org.organizationId, org.userId);
    const first = await run(org);
    expect(first.status).toBe('completed');

    // The interruption this models: the posting and the steps were written, and the process stopped before the run recorded that it had finished.
    await prisma.accountingStockCutoverExecution.update({
      where: { organization_id: org.organizationId },
      data: { status: 'running', finished_at: null, comparison: Prisma.DbNull },
    });

    const resumed = await run(org);
    expect(resumed.status).toBe('completed');
    expect(resumed.executionId).toBe(first.executionId);
    expect(resumed.carried).toEqual([]);
    expect(resumed.resumed).toEqual([org.branchId]);
    // The opening was not posted again: the source event is the guard, and the run reports that it found one rather than writing one.
    expect(await journalCount(org, bookId)).toBe(1);
    expect(resumed.comparison?.posted).toBe(false);
    expect(resumed.comparison?.journalId).toBe(first.comparison?.journalId);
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
