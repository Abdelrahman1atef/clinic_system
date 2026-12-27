/**
 * 079 WP-16 (#870, T101-02 follow-up): place stock recorded before #853 on the branch's default shelf, once, during an upgrade.
 *
 * Before T101-01 a balance was recorded against the branch and no shelf, so an installation that upgrades carries balances with no allocation rows. The
 * reconciliation T101-02 added reports each of those as a difference between the shelves and the balance, and the close refuses the month on it - correctly,
 * because nobody can say where that stock is. This backfill answers the question the data cannot: it places the whole balance on the branch's default
 * location, which is the shelf a write would have chosen had it happened after T101-01, and it writes nothing for a balance that already has allocations.
 *
 * What it asserts about the past, stated plainly: the placement is a guess. Nobody recorded where the stock physically is, so the record this run produces
 * says "placed on the default shelf by the upgrade", not "found there". That is why the run report is part of the change rather than a console line - it
 * names every row the run wrote, with the shelf it went to.
 *
 * Dry run is the default. Every upgrade applies it after the queue schema: the `migrate` service in `deploy/compose.yaml`, and step 7 of `native-stack.ps1`.
 * By hand, after `prisma migrate deploy`, with the application stopped or before it starts:
 *   node dist/cli/backfill-stock-allocations.js --apply [--batch-size 100] [--report stock-allocation-backfill.json]
 * Requires DATABASE_BYPASS_URL or DATABASE_MIGRATION_URL. Re-running places nothing: a balance with any allocation is skipped.
 */
import dotenv from 'dotenv';

dotenv.config();

import { writeFileSync } from 'fs';
import { PrismaClient, type Prisma } from '@prisma/client';
import { checkConnectionUrl } from './identity-check';
import { defaultLocationOf } from '../modules/accounting/costs.service';

const BACKFILL_BATCH_SIZE = 100;
/** A batch is several statements a row, and Prisma's default of five seconds ended a run over 1,200 items on a fast machine. */
const BATCH_TIMEOUT_MS = 60_000;

type Candidate = { organization_id: string; book_id: string; item_id: string; branch_id: string; quantity_milli: string };
export type Placement = Candidate & { storage_location_id: string };
export type BackfillReport = {
  mode: 'dry_run' | 'apply';
  batch_size: number;
  unplaced_before: number;
  unplaced_after: number;
  placed: number;
  placements: Placement[];
  by_branch: Array<{ organization_id: string; branch_id: string; rows: number; quantity_milli: string }>;
};

/**
 * The shelf a write would have chosen after T101-01 - asked of the service that chooses it, never re-derived here. `defaultLocationOf` also creates the
 * default warehouse and location when the branch has neither. A branch that has a warehouse but no location is the same upgrade state one level down, so
 * this run creates the default shelf there rather than refusing the placement: the point of the run is that no balance is left without a shelf.
 */
const defaultLocation = async (tx: Prisma.TransactionClient, organizationId: string, branchId: string): Promise<string> => {
  const found = await defaultLocationOf(tx, organizationId, branchId);
  if (found) return found;
  const warehouse = await tx.warehouse.findFirst({
    where: { organization_id: organizationId, branch_id: branchId },
    orderBy: [{ is_default: 'desc' }, { created_at: 'asc' }],
    select: { id: true },
  });
  if (!warehouse) throw new Error(`branch ${branchId} has no warehouse and the default could not be created`);
  const created = await tx.storageLocation.create({
    data: { organization_id: organizationId, warehouse_id: warehouse.id, code: 'DEFAULT', name: 'Default location', is_default: true },
    select: { id: true },
  });
  return created.id;
};

/** Balances with a quantity and no allocation at all - the state that predates T101-01. A zero balance is not a difference and is left alone. */
const candidates = (db: PrismaClient, batchSize: number): Promise<Candidate[]> =>
  db.$queryRaw<Candidate[]>`
    SELECT b.organization_id::text AS organization_id, b.book_id::text AS book_id, b.item_id::text AS item_id, b.branch_id::text AS branch_id,
      b.quantity_milli::text AS quantity_milli
    FROM accounting_stock_balances b
    WHERE b.quantity_milli <> 0
      AND NOT EXISTS (
        SELECT 1 FROM accounting_stock_allocations a
        WHERE a.organization_id = b.organization_id AND a.book_id = b.book_id AND a.item_id = b.item_id AND a.branch_id = b.branch_id
      )
    ORDER BY b.organization_id, b.branch_id, b.item_id
    LIMIT ${batchSize}`;

export const backfillStockAllocations = async (db: PrismaClient, options: { batchSize?: number; apply?: boolean } = {}): Promise<BackfillReport> => {
  const batchSize = options.batchSize ?? BACKFILL_BATCH_SIZE;
  const apply = options.apply ?? false;
  const unplacedBefore = (await candidates(db, Number.MAX_SAFE_INTEGER)).length;
  const placements: Placement[] = [];

  if (apply) {
    while (true) {
      const batch = await db.$transaction(async (tx) => {
        const rows = await candidates(db, batchSize);
        const written: Placement[] = [];
        for (const row of rows) {
          // Hold the balance while it is placed, so a concurrent writer cannot move it under the row this run is about to assert.
          await tx.$executeRaw`SELECT 1 FROM accounting_stock_balances
            WHERE organization_id = ${row.organization_id}::uuid AND book_id = ${row.book_id}::uuid
              AND item_id = ${row.item_id}::uuid AND branch_id = ${row.branch_id}::uuid FOR UPDATE`;
          const placed = await tx.accountingStockAllocation.count({
            where: { organization_id: row.organization_id, book_id: row.book_id, item_id: row.item_id, branch_id: row.branch_id },
          });
          if (placed > 0) continue;
          const storage_location_id = await defaultLocation(tx, row.organization_id, row.branch_id);
          await tx.accountingStockAllocation.create({
            data: { organization_id: row.organization_id, book_id: row.book_id, item_id: row.item_id, branch_id: row.branch_id, storage_location_id,
              quantity_milli: BigInt(row.quantity_milli) },
          });
          written.push({ ...row, storage_location_id });
        }
        // Scanned, not written: a row placed by a concurrent writer is a row this pass still looked at, and breaking on the written count would end the
        // run early with the remaining candidates unplaced.
        return { scanned: rows.length, written };
      }, { timeout: BATCH_TIMEOUT_MS });
      placements.push(...batch.written);
      if (batch.scanned < batchSize) break;
    }
  }

  const unplacedAfter = (await candidates(db, Number.MAX_SAFE_INTEGER)).length;
  const byBranch = new Map<string, { organization_id: string; branch_id: string; rows: number; quantity_milli: bigint }>();
  for (const row of placements) {
    const key = `${row.organization_id}:${row.branch_id}`;
    const entry = byBranch.get(key) ?? { organization_id: row.organization_id, branch_id: row.branch_id, rows: 0, quantity_milli: 0n };
    entry.rows += 1;
    entry.quantity_milli += BigInt(row.quantity_milli);
    byBranch.set(key, entry);
  }
  return {
    mode: apply ? 'apply' : 'dry_run',
    batch_size: batchSize,
    unplaced_before: unplacedBefore,
    unplaced_after: unplacedAfter,
    placed: placements.length,
    placements,
    by_branch: [...byBranch.values()].map((entry) => ({ ...entry, quantity_milli: entry.quantity_milli.toString() })),
  };
};

const numberOption = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < 1 || value > 5000) throw new Error(`${name} must be an integer from 1 to 5000`);
  return value;
};

const stringOption = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const batchSize = numberOption('--batch-size', BACKFILL_BATCH_SIZE);
  const reportPath = stringOption('--report');
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const report = await backfillStockAllocations(db, { batchSize, apply });
    console.log(`Mode: ${report.mode}`);
    console.log(`Balances with no shelf before: ${report.unplaced_before}`);
    console.log(`Rows placed: ${report.placed}`);
    console.log(`Balances with no shelf after: ${report.unplaced_after}`);
    // The upgrade's log is the record of the guess, so it names every row and not only the totals.
    for (const row of report.placements) console.log(`placed item ${row.item_id}: ${row.quantity_milli} milli on shelf ${row.storage_location_id}`);
    for (const row of report.by_branch) console.log(`${row.organization_id} ${row.branch_id}: ${row.rows} rows, ${row.quantity_milli} milli placed on the default shelf`);
    if (reportPath) {
      writeFileSync(reportPath, JSON.stringify(report, null, 2));
      console.log(`Report written to ${reportPath}`);
    }
  } finally {
    await db.$disconnect();
  }
};

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
