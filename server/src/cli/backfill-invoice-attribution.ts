/**
 * Resumable attribution backfill for historical invoices. Dry-run is the default.
 * Apply only after invoice creation is in maintenance/compatible-version mode:
 * node dist/cli/backfill-invoice-attribution.js --apply --maintenance-confirmed [--batch-size 500]
 * Requires DATABASE_BYPASS_URL or DATABASE_MIGRATION_URL. Re-running skips already classified invoices.
 */
import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';
import { checkConnectionUrl } from './identity-check';
import { lockInvoiceAttributionBackfill } from '../shared/invoice-attribution-lock';

const BACKFILL_BATCH_SIZE = 500;
const numberOption = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < 1 || value > 5000) throw new Error(`${name} must be an integer from 1 to 5000`);
  return value;
};

export const backfillInvoiceAttribution = async (db: PrismaClient, batchSize = BACKFILL_BATCH_SIZE, apply = false) => {
  const { remaining, proposals } = await db.$transaction(async (tx) => {
    const [{ count }] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM invoices WHERE financial_provider_source IS NULL`;
    const sourceProposals = await tx.$queryRaw<{ source: string; count: number }[]>`
      SELECT CASE
          WHEN e.provider_id IS NOT NULL THEN 'legacy_observed'::"InvoiceAttributionSource"
          WHEN tp.provider_id IS NOT NULL THEN 'treatment_plan'::"InvoiceAttributionSource"
          WHEN ap.provider_id IS NOT NULL THEN 'appointment'::"InvoiceAttributionSource"
          ELSE 'explicit_unattributed'::"InvoiceAttributionSource"
        END::text AS source, count(*)::int AS count
      FROM invoices i
      LEFT JOIN encounters e ON e.id = i.encounter_id
      LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
      LEFT JOIN appointments ap ON ap.id = i.appointment_id
      WHERE i.financial_provider_source IS NULL
      GROUP BY 1 ORDER BY 1`;
    return { remaining: count, proposals: sourceProposals };
  }, { isolationLevel: 'RepeatableRead' });

  let updated = 0;
  let remainingAfter = remaining;
  if (apply) {
    while (true) {
      const result = await db.$transaction(async (tx) => {
        await lockInvoiceAttributionBackfill(tx);
        const batch = await tx.$executeRaw`
          WITH candidates AS (
            SELECT i.id, COALESCE(e.provider_id, tp.provider_id, ap.provider_id) AS provider_id,
              CASE
                WHEN e.provider_id IS NOT NULL THEN 'legacy_observed'::"InvoiceAttributionSource"
                WHEN tp.provider_id IS NOT NULL THEN 'treatment_plan'::"InvoiceAttributionSource"
                WHEN ap.provider_id IS NOT NULL THEN 'appointment'::"InvoiceAttributionSource"
                ELSE 'explicit_unattributed'::"InvoiceAttributionSource"
              END AS source
            FROM invoices i
            LEFT JOIN encounters e ON e.id = i.encounter_id
            LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
            LEFT JOIN appointments ap ON ap.id = i.appointment_id
            WHERE i.financial_provider_source IS NULL
            ORDER BY i.id
            LIMIT ${batchSize}
            FOR UPDATE OF i SKIP LOCKED
          )
          UPDATE invoices i
          SET financial_provider_id = candidates.provider_id,
              financial_provider_source = candidates.source,
              financial_provider_recorded_at = CURRENT_TIMESTAMP
          FROM candidates
          WHERE i.id = candidates.id AND i.financial_provider_source IS NULL`;
        const [count] = await tx.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM invoices WHERE financial_provider_source IS NULL`;
        return { batch, remaining: count.count };
      });
      updated += result.batch;
      remainingAfter = result.remaining;
      if (remainingAfter === 0) break;
      if (result.batch === 0) throw new Error('Invoice attribution backfill made no progress; stop writers and retry during maintenance.');
    }
  }
  return { mode: apply ? 'apply' as const : 'dry_run' as const, batch_size: batchSize, remaining_before: remaining, remaining_after: remainingAfter, updated, proposals };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  if (apply && !process.argv.includes('--maintenance-confirmed')) {
    throw new Error('Refusing to backfill without --maintenance-confirmed; stop invoice writers or verify every writer stamps attribution first.');
  }
  const batchSize = numberOption('--batch-size', BACKFILL_BATCH_SIZE);
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const report = await backfillInvoiceAttribution(db, batchSize, apply);
    console.log(`Mode: ${report.mode}`);
    console.log(`Unclassified before run: ${report.remaining_before}`);
    console.log(`Rows updated: ${report.updated}`);
    console.log(`Unclassified after run: ${report.remaining_after}`);
    for (const row of report.proposals) console.log(`${row.source}: ${row.count}`);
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
