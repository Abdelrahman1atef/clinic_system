import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { generateStockMapping } from '../../src/modules/accounting/stock-cutover-mapping.service';
import { buildCutoverOpening, requirePostableOpening } from '../../src/modules/accounting/stock-cutover-opening.service';

/**
 * 079 WP-15 T122-02 (G70 FR-061, INV-09): the opening the cutover produces, valued from the layers that produced it.
 *
 * The rules proven here are the ones that decide whether an opening is true: it takes its shape from the book (operational without one, financial with
 * one), it will not state an opening over evidence that refused rows, and a layer that disagrees with its balance is a blocker that names both numbers
 * rather than a number nobody can defend.
 *
 * Every seed below is a row the database will hold - the constraints were read before it was written: `accounting_stock_items_sku_check` refuses a blank
 * SKU, a receipt number is unique per supplier, a balance cannot be negative, and a layer needs the receipt line that produced it.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Opening ${email}`, email, phone: '+966500000005' } });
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

const makeBook = async (org: SeededContext, activated: boolean) =>
  (
    await prisma.accountingBook.create({
      data: {
        organization_id: org.organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
        cutover_day: new Date('2026-01-01T00:00:00.000Z'), stock_method: 'moving_average',
        activated_at: activated ? new Date('2026-01-01T00:00:00.000Z') : null,
      },
      select: { id: true },
    })
  ).id;

/** One item with one balance and one layer for it, so the two records of the same stock can be made to agree or disagree on purpose. */
const seedStock = async (
  org: SeededContext,
  bookId: string,
  input: { sku: string; balanceValue: bigint; layerValue: bigint; receiptNumber: string; balanceQuantityMilli?: bigint; layerQuantityMilli?: bigint }
) => {
  const item = await prisma.accountingStockItem.create({
    data: { organization_id: org.organizationId, book_id: bookId, sku: input.sku, name: input.sku, unit: 'box' }, select: { id: true },
  });
  await prisma.accountingStockBalance.create({
    data: { organization_id: org.organizationId, book_id: bookId, item_id: item.id, branch_id: org.branchId, quantity_milli: input.balanceQuantityMilli ?? 1_000n, value_minor: input.balanceValue },
  });
  const supplier = await prisma.accountingSupplier.create({
    data: { organization_id: org.organizationId, book_id: bookId, code: `SUP-${input.receiptNumber}`, name: `Supplier ${input.receiptNumber}` }, select: { id: true },
  });
  const receipt = await prisma.accountingStockReceipt.create({
    data: {
      organization_id: org.organizationId, book_id: bookId, supplier_id: supplier.id, branch_id: org.branchId, receipt_number: input.receiptNumber,
      received_on: new Date('2026-01-02T00:00:00.000Z'), actor_id: org.userId, idempotency_key: `receipt-${input.receiptNumber}`,
      request_hash: 'x'.repeat(64),
    },
    select: { id: true },
  });
  const line = await prisma.accountingStockReceiptLine.create({
    data: {
      organization_id: org.organizationId, book_id: bookId, receipt_id: receipt.id, item_id: item.id, line_number: 1,
      quantity_milli: 1_000n, unit_cost_minor: input.layerValue, value_minor: input.layerValue,
    },
    select: { id: true },
  });
  await prisma.accountingStockLayer.create({
    data: {
      organization_id: org.organizationId, book_id: bookId, item_id: item.id, branch_id: org.branchId, receipt_line_id: line.id,
      received_on: new Date('2026-01-02T00:00:00.000Z'), original_quantity_milli: input.layerQuantityMilli ?? 1_000n,
      original_value_minor: input.layerValue, remaining_quantity_milli: input.layerQuantityMilli ?? 1_000n, remaining_value_minor: input.layerValue,
    },
  });
  return item.id;
};

const map = (organizationId: string, actorId: string, fingerprint = 'a'.repeat(64)) =>
  inOrg(organizationId, (tx) => generateStockMapping(tx, { organizationId, actorId, manifestFingerprint: fingerprint }));

describe('the cutover opening (T122-02)', () => {
  // One clinic per case, because a book is unique per organisation and the mapping run is unique per book: sharing one clinic across the cases made the
  // second `accountingBook.create` fail on `Unique constraint failed on the fields: (organization_id)`, which is how this suite first failed in the shard.
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('states an operational opening, and posts nothing, when the clinic has no active book', async () => {
    const org = await seedClinic('opening-operational@test.clinic');
    const bookId = await makeBook(org, false);
    await seedStock(org, bookId, { sku: 'GLOVE-M', balanceValue: 10_000n, layerValue: 10_000n, receiptNumber: 'R-1' });
    await map(org.organizationId, org.userId);

    const opening = await inOrg(org.organizationId, (tx) => buildCutoverOpening(tx, { organizationId: org.organizationId, bookId }));
    expect(opening.mode).toBe('operational');
    expect(opening.blockers).toEqual([]);
    expect(opening.branches).toHaveLength(1);
    expect(opening.branches[0].valueMinor).toBe(10_000n);
    expect(opening.totalMinor).toBe(10_000n);
    // And it cannot be posted, because there is no book to post it to.
    await expect(inOrg(org.organizationId, (tx) => requirePostableOpening(tx, { organizationId: org.organizationId, bookId }))).rejects.toThrow();
  });

  it('states a financial opening when the book is active, and offers it for posting', async () => {
    const org = await seedClinic('opening-financial@test.clinic');
    const bookId = await makeBook(org, true);
    await seedStock(org, bookId, { sku: 'GLOVE-L', balanceValue: 25_000n, layerValue: 25_000n, receiptNumber: 'R-2' });
    await map(org.organizationId, org.userId);

    const opening = await inOrg(org.organizationId, (tx) => requirePostableOpening(tx, { organizationId: org.organizationId, bookId }));
    expect(opening.mode).toBe('financial');
    expect(opening.totalMinor).toBe(25_000n);
    expect(opening.blockers).toEqual([]);
  });

  it('refuses to state an opening over a book that has no mapping run', async () => {
    const org = await seedClinic('opening-unmapped@test.clinic');
    const bookId = await makeBook(org, false);
    await seedStock(org, bookId, { sku: 'MASK-1', balanceValue: 5_000n, layerValue: 5_000n, receiptNumber: 'R-3' });

    const opening = await inOrg(org.organizationId, (tx) => buildCutoverOpening(tx, { organizationId: org.organizationId, bookId }));
    expect(opening.blockers.map((b) => b.reason)).toEqual(['mapping_run_missing']);
    expect(opening.branches).toEqual([]);
  });

  it('names both numbers when a layer and its balance disagree, rather than choosing one', async () => {
    const org = await seedClinic('opening-mismatch@test.clinic');
    const bookId = await makeBook(org, false);
    const itemId = await seedStock(org, bookId, { sku: 'BAND-1', balanceValue: 12_000n, layerValue: 9_000n, receiptNumber: 'R-4' });
    await map(org.organizationId, org.userId);

    const opening = await inOrg(org.organizationId, (tx) => buildCutoverOpening(tx, { organizationId: org.organizationId, bookId }));
    const mismatch = opening.blockers.find((b) => b.reason === 'layer_balance_mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch?.itemId).toBe(itemId);
    expect(mismatch?.layersMinor).toBe('9000');
    expect(mismatch?.balancesMinor).toBe('12000');
    // The mismatched pair contributes nothing to the opening: a number chosen from two disagreeing records is a number nobody can defend.
    expect(opening.totalMinor).toBe(0n);
  });

  it('names both numbers when a layer and its balance agree on value and disagree on quantity', async () => {
    const org = await seedClinic('opening-quantity@test.clinic');
    const bookId = await makeBook(org, false);
    // 400 units left in the layer, 1 000 in the balance, both valued at 10 000 minor. The value agrees and the position does not - which is the case that
    // passed before this check existed, because the opening read the value and left `quantity_milli` selected but unused.
    const itemId = await seedStock(org, bookId, {
      sku: 'QTY-1', balanceValue: 10_000n, layerValue: 10_000n, receiptNumber: 'R-6', balanceQuantityMilli: 1_000n, layerQuantityMilli: 400n,
    });
    await map(org.organizationId, org.userId);

    const opening = await inOrg(org.organizationId, (tx) => buildCutoverOpening(tx, { organizationId: org.organizationId, bookId }));
    const mismatch = opening.blockers.find((b) => b.reason === 'layer_balance_mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch?.itemId).toBe(itemId);
    expect(mismatch?.layersQuantityMilli).toBe('400');
    expect(mismatch?.balancesQuantityMilli).toBe('1000');
    expect(mismatch?.layersMinor).toBe('10000');
    expect(mismatch?.balancesMinor).toBe('10000');
    // And the pair contributes nothing: an opening stated over 400 and 1 000 is a position nobody can defend.
    expect(opening.totalMinor).toBe(0n);
  });

  it('refuses to state an opening over a mapping run that refused rows', async () => {
    const org = await seedClinic('opening-refused@test.clinic');
    const bookId = await makeBook(org, false);
    await seedStock(org, bookId, { sku: 'CAP-1', balanceValue: 4_000n, layerValue: 4_000n, receiptNumber: 'R-5' });
    // Two receipts under one number from two different suppliers: the identity cannot be stated, so the mapping refuses them and the run carries a refusal.
    for (const [code, key] of [['SUP-D1', 'dup-1'], ['SUP-D2', 'dup-2']] as const) {
      const supplier = await prisma.accountingSupplier.create({
        data: { organization_id: org.organizationId, book_id: bookId, code, name: code }, select: { id: true },
      });
      await prisma.accountingStockReceipt.create({
        data: {
          organization_id: org.organizationId, book_id: bookId, supplier_id: supplier.id, branch_id: org.branchId, receipt_number: 'DUP-1',
          received_on: new Date('2026-01-02T00:00:00.000Z'), actor_id: org.userId, idempotency_key: key, request_hash: 'y'.repeat(64),
        },
      });
    }
    await map(org.organizationId, org.userId);

    const opening = await inOrg(org.organizationId, (tx) => buildCutoverOpening(tx, { organizationId: org.organizationId, bookId }));
    expect(opening.blockers.map((b) => b.reason)).toContain('mapping_refused_rows');
  });
});
