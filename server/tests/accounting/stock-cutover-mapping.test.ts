import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { generateStockMapping, type MappingRunResult } from '../../src/modules/accounting/stock-cutover-mapping.service';

/**
 * 079 WP-15 T122-01 (G70 FR-061, INV-09): the mapping table over the stock a book already holds, written as evidence before the cutover.
 *
 * What is proven: every row of the five kinds is identified and mapped, each refusal reason is reached by a row that deserves it, and the evidence
 * behaves like evidence - the same recovery point replays the run it wrote, and a different one is refused rather than producing a second answer.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Mapping ${email}`, email, phone: '+966500000004' } });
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

const FINGERPRINT = 'a'.repeat(64);

describe('the stock cutover mapping (T122-01)', () => {
  let org: SeededContext;
  let bookId: string;
  let supplierId: string;
  let firstRun: MappingRunResult;

  beforeAll(async () => {
    await resetDb();
    org = await seedClinic('mapping@test.clinic');
    const book = await prisma.accountingBook.create({
      data: {
        organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
        cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average',
      },
      select: { id: true },
    });
    bookId = book.id;

    // One item, with a SKU. An item without one cannot exist (`accounting_stock_items_sku_check`), which is why the service has no branch for it and why
    // the constraint is pinned below instead of a case being written for a row the database will not hold.
    const goodItem = await prisma.accountingStockItem.create({
      data: { organization_id: org.organizationId, book_id: bookId, sku: 'GLOVE-M', name: 'Gloves M', unit: 'box' }, select: { id: true },
    });

    await prisma.accountingStockBalance.create({
      data: { organization_id: org.organizationId, book_id: bookId, item_id: goodItem.id, branch_id: org.branchId, quantity_milli: 5_000n, value_minor: 10_000n },
    });

    const supplier = await prisma.accountingSupplier.create({
      data: { organization_id: org.organizationId, book_id: bookId, code: 'SUP-1', name: 'Supplier One' }, select: { id: true },
    });
    const otherSupplier = await prisma.accountingSupplier.create({
      data: { organization_id: org.organizationId, book_id: bookId, code: 'SUP-2', name: 'Supplier Two' }, select: { id: true },
    });
    supplierId = supplier.id;
    // Two receipts under one number from two different suppliers - which is what a real book can hold, because the unique key is per supplier. Neither
    // can claim the identity on its own, so both are refused rather than one being chosen.
    const receipt = await prisma.accountingStockReceipt.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, supplier_id: supplier.id, branch_id: org.branchId, receipt_number: 'R-1',
        received_on: new Date('2026-01-02T00:00:00.000Z'), actor_id: org.userId, idempotency_key: 'receipt-1', request_hash: 'x'.repeat(64),
      },
      select: { id: true },
    });
    await prisma.accountingStockReceipt.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, supplier_id: otherSupplier.id, branch_id: org.branchId, receipt_number: 'R-1',
        received_on: new Date('2026-01-03T00:00:00.000Z'), actor_id: org.userId, idempotency_key: 'receipt-2', request_hash: 'y'.repeat(64),
      },
    });
    const line = await prisma.accountingStockReceiptLine.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, receipt_id: receipt.id, item_id: goodItem.id, line_number: 1,
        quantity_milli: 5_000n, unit_cost_minor: 2_000n, value_minor: 10_000n,
      },
      select: { id: true },
    });
    await prisma.accountingStockLayer.create({
      data: {
        organization_id: org.organizationId, book_id: bookId, item_id: goodItem.id, branch_id: org.branchId, receipt_line_id: line.id,
        received_on: new Date('2026-01-02T00:00:00.000Z'), original_quantity_milli: 5_000n, original_value_minor: 10_000n,
        remaining_quantity_milli: 5_000n, remaining_value_minor: 10_000n,
      },
    });
    // A movement's idempotency key is unique per book, so two movements cannot share one - which is why the service has no duplicate branch. A blank key is
    // possible exactly once, and that is the row whose identity cannot be stated.
    for (const [key, day] of [['movement-1', '2026-01-04'], ['', '2026-01-05']] as const) {
      await prisma.accountingStockMovement.create({
        data: {
          organization_id: org.organizationId, book_id: bookId, branch_id: org.branchId, movement_kind: 'consumption', reason: 'used in a visit',
          effective_day: new Date(`${day}T00:00:00.000Z`), actor_id: org.userId, idempotency_key: key, request_hash: 'z'.repeat(64),
        },
      });
    }
  });
  afterAll(disconnectDb);

  it('maps every row it can identify and counts all five kinds', async () => {
    firstRun = await inOrg(org.organizationId, (tx) =>
      generateStockMapping(tx, { organizationId: org.organizationId, actorId: org.userId, manifestFingerprint: FINGERPRINT })
    );
    expect(firstRun.counts).toEqual({ items: 1, balances: 1, receipts: 2, layers: 1, movements: 2 });
    expect(firstRun.manifestFingerprint).toBe(FINGERPRINT);
    // The refusals a caller is handed, in the order the run planned them and with the sentence that says why. A run that reported the reasons without them
    // would leave the clinic to work out which receipt number collided.
    expect(firstRun.refused.map((row) => `${row.kind}:${row.reason}:${row.detail}`)).toEqual([
      'receipts:duplicate_identity:more than one receipt carries the number R-1',
      'receipts:duplicate_identity:more than one receipt carries the number R-1',
      'movements:missing_identity:the movement carries no idempotency key',
    ]);
    expect(firstRun.refusedCount).toBe(firstRun.refused.length);
  });

  it('refuses each row whose identity cannot be stated, with the reason it cannot', async () => {
    const run = await prisma.accountingStockCutoverRun.findFirst({ where: { organization_id: org.organizationId, book_id: bookId } });
    expect(run).not.toBeNull();
    const refusals = await prisma.accountingStockCutoverMapping.findMany({
      where: { organization_id: org.organizationId, book_id: bookId, run_id: run!.id, refusal_reason: { not: null } },
      select: { source_kind: true, refusal_reason: true, target_ref: true },
      orderBy: { source_kind: 'asc' },
    });
    expect(refusals.map((row) => `${row.source_kind}:${row.refusal_reason}`).sort()).toEqual([
      'movements:missing_identity',
      'receipts:duplicate_identity',
      'receipts:duplicate_identity',
    ]);
    // A refusal carries no target: the refusal list is the evidence, not a second place beside it.
    expect(refusals.every((row) => row.target_ref === null)).toBe(true);
  });

  it('cannot be handed an item with no SKU, a receipt number twice for one supplier, or a key twice, because the database refuses all three', async () => {
    // The service maps an item by its SKU and has no branch for a blank one. That is only safe while this holds; a guard no row can reach is a defect, so
    // the constraints are pinned here rather than dead branches being kept in the service.
    await expect(
      prisma.accountingStockItem.create({
        data: { organization_id: org.organizationId, book_id: bookId, sku: '   ', name: 'Unnamed item', unit: 'unit' },
      })
    ).rejects.toThrow();
    // And a receipt number can be used once per supplier, so the same number twice for one supplier is refused - the cross-supplier pair seeded above is
    // therefore the only duplicate a real book can hold, which is what makes the service's duplicate branch reachable.
    await expect(
      prisma.accountingStockReceipt.create({
        data: {
          organization_id: org.organizationId, book_id: bookId, supplier_id: supplierId, branch_id: org.branchId, receipt_number: 'R-1',
          received_on: new Date('2026-01-07T00:00:00.000Z'), actor_id: org.userId, idempotency_key: 'receipt-3', request_hash: 'v'.repeat(64),
        },
      })
    ).rejects.toThrow();
    // And a blank movement key can exist once, which is why that one branch is real.
    await expect(
      prisma.accountingStockMovement.create({
        data: {
          organization_id: org.organizationId, book_id: bookId, branch_id: org.branchId, movement_kind: 'consumption', reason: 'second blank key',
          effective_day: new Date('2026-01-06T00:00:00.000Z'), actor_id: org.userId, idempotency_key: '', request_hash: 'w'.repeat(64),
        },
      })
    ).rejects.toThrow();
  });

  it('maps the rows it can identify to themselves, by identity', async () => {
    const run = await prisma.accountingStockCutoverRun.findFirst({ where: { organization_id: org.organizationId, book_id: bookId } });
    const mapped = await prisma.accountingStockCutoverMapping.findMany({
      where: { organization_id: org.organizationId, book_id: bookId, run_id: run!.id, refusal_reason: null },
      select: { source_kind: true, identity_key: true, source_ref: true, target_ref: true },
      orderBy: { identity_key: 'asc' },
    });
    expect(mapped.map((row) => row.identity_key)).toEqual(['balance:GLOVE-M@MAIN', 'item:GLOVE-M', 'layer:R-1/1@MAIN', 'movement:movement-1']);
    expect(mapped.every((row) => row.source_ref === row.target_ref)).toBe(true);
  });

  it('replays the run it wrote when the recovery point is the same', async () => {
    const first = await prisma.accountingStockCutoverRun.findFirst({ where: { organization_id: org.organizationId, book_id: bookId }, select: { id: true } });
    const again = await inOrg(org.organizationId, (tx) =>
      generateStockMapping(tx, { organizationId: org.organizationId, actorId: org.userId, manifestFingerprint: FINGERPRINT })
    );
    expect(again.runId).toBe(first!.id);
    expect(await prisma.accountingStockCutoverRun.count({ where: { organization_id: org.organizationId, book_id: bookId } })).toBe(1);
    // The replay answers with the run it wrote, not a second reading of it: same counts, same refusals, same sentences, same order. Comparing only the id and
    // the run count is what let an empty detail and a different order through before.
    expect(again.counts).toEqual(firstRun.counts);
    expect(again.refusedCount).toBe(firstRun.refusedCount);
    expect(again.refused).toEqual(firstRun.refused);
    // And the sentences themselves, literally: comparing the replay to the first call alone would pass if both answered with nothing.
    expect(again.refused.map((row) => row.detail)).toEqual([
      'more than one receipt carries the number R-1',
      'more than one receipt carries the number R-1',
      'the movement carries no idempotency key',
    ]);
  });

  it('refuses a second mapping against a different recovery point', async () => {
    await expect(
      inOrg(org.organizationId, (tx) =>
        generateStockMapping(tx, { organizationId: org.organizationId, actorId: org.userId, manifestFingerprint: 'b'.repeat(64) })
      )
    ).rejects.toThrow();
    expect(await prisma.accountingStockCutoverRun.count({ where: { organization_id: org.organizationId, book_id: bookId } })).toBe(1);
  });
});
