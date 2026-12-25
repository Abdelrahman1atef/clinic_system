/**
 * 079 WP-15 T122-05 (G70 FR-061, INV-09): the fixture the rollback drill seeds before it takes its recovery point.
 *
 * The demo clinic creates no accounting at all - no book, no stock - so the drill would have nothing to cut over. This prepares one organisation for it through
 * the **real services**: `prepareBookSetup` writes the starter chart without activating the book (activating is what the cutover does), and a single
 * `receiveStock` carries every item in one receipt, which is also the only way to write a layer: a layer's identity is immutable and its remaining quantity
 * cannot exceed the original, so a fixture that wrote rows by hand would be testing its own arithmetic against the constraints.
 *
 * It is a fixture, not a product path: nothing in `server/src` calls it, and it exists so the drill can run at a known size.
 *
 *   node dist/cli/cutover-drill-fixture.js --organization <uuid> --actor <uuid> [--items 200] [--json]
 */
import dotenv from 'dotenv';

dotenv.config();

import prisma, { withRequestOrganization } from '../config/db';
import { runAsOrganization } from '../shared/request-context';
import { prepareBookSetup } from '../modules/accounting/book-setup.service';
import { STARTER_CHART } from '../modules/accounting/starter-chart';
import { createStockItem, createSupplier, receiveStock } from '../modules/accounting/costs.service';

export interface CutoverFixtureOptions {
  organizationId: string;
  actorId: string;
  /** How many items, each with its own balance and layer, the drilled book holds. */
  items: number;
}

export interface CutoverFixture {
  bookId: string;
  branchId: string;
  items: number;
  receiptId: string;
}

export const prepareCutoverFixture = async (options: CutoverFixtureOptions): Promise<CutoverFixture> =>
  runAsOrganization(options.organizationId, () =>
    withRequestOrganization(options.organizationId, async (tx) => {
      const book = await prepareBookSetup(tx, options.organizationId, options.actorId, {
        cutover_day: '2026-01-01', fiscal_start_month: 1, stock_method: 'moving_average', accounts: [...STARTER_CHART],
      });
      const branch = await tx.branch.findFirst({
        where: { organization_id: options.organizationId },
        select: { id: true },
        orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }],
      });
      if (!branch) throw new Error('cutover-drill-fixture: the organisation has no branch');

      const supplier = await createSupplier(tx, { organizationId: options.organizationId, actorId: options.actorId, code: 'DRILL-SUP', name: 'Drill supplier' });
      const itemIds: string[] = [];
      for (let index = 0; index < options.items; index += 1) {
        const item = await createStockItem(tx, {
          organizationId: options.organizationId, actorId: options.actorId, sku: `DRILL-${index}`, name: `Drill item ${index}`, unit: 'box',
        });
        itemIds.push(item.id);
      }
      const receipt = await receiveStock(tx, {
        organizationId: options.organizationId,
        actorId: options.actorId,
        idempotencyKey: 'drill-receipt-1',
        body: {
          supplier_id: supplier.id,
          branch_id: branch.id,
          receipt_number: 'DRILL-1',
          received_on: '2026-01-02',
          // The receipt input takes the amounts as strings; the service does the bigint arithmetic.
          lines: itemIds.map((itemId) => ({ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '10000' })),
        },
      });
      return { bookId: book.id, branchId: branch.id, items: itemIds.length, receiptId: receipt.id };
    }));

const usage = 'usage: cutover-drill-fixture --organization <uuid> --actor <uuid> [--items 200] [--json]';

export const parseArgs = (argv: readonly string[]): CutoverFixtureOptions => {
  const value = (flag: string) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const organizationId = value('--organization');
  const actorId = value('--actor');
  if (!organizationId || !actorId) throw new Error(usage);
  const items = Number(value('--items') ?? 200);
  if (!Number.isInteger(items) || items < 1 || items > 10_000) throw new Error(`--items must be a whole number between 1 and 10000: ${value('--items')}`);
  return { organizationId, actorId, items };
};

const main = async (): Promise<number> => {
  let options: CutoverFixtureOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  try {
    const fixture = await prepareCutoverFixture(options);
    console.log(process.argv.includes('--json') ? JSON.stringify(fixture) : `drill fixture ready: ${fixture.items} item(s) in book ${fixture.bookId}`);
    return 0;
  } catch (error) {
    console.error(`cutover-drill-fixture could not prepare the organisation: ${(error as Error).message}`);
    return 2;
  }
};

if (require.main === module) {
  main()
    .then(async (code) => { await prisma.$disconnect(); process.exit(code); })
    .catch(async (error) => { console.error(error); await prisma.$disconnect(); process.exit(2); });
}
