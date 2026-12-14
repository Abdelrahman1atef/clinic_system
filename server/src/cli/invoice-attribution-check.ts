/**
 * Read-only parity/anomaly report for the care-episode invoice attribution migration.
 * Run with the cross-tenant bypass/owner connection: node dist/cli/invoice-attribution-check.js [--json].
 * No invoice or attribution row is changed by this command.
 */
import dotenv from 'dotenv';

dotenv.config();

import { Prisma, PrismaClient } from '@prisma/client';
import { checkConnectionUrl } from './identity-check';

type AttributionGroup = {
  basis: 'legacy_parent' | 'recorded_snapshot';
  organization_id: string;
  branch_id: string;
  patient_id: string;
  currency: string;
  provider_id: string | null;
  invoice_count: number;
  invoice_ids: string[];
  billed_total: string;
  credited_total: string;
  collected_total: string;
  refunded_total: string;
};

type AttributionMismatch = {
  invoice_id: string;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  currency: string;
  legacy_provider_id: string | null;
  snapshot_provider_id: string | null;
  financial_provider_source: string | null;
  billed_total: string;
  credited_total: string;
  collected_total: string;
  refunded_total: string;
};

export const invoiceAttributionReport = async (db: PrismaClient) => db.$transaction(async (tx) => {
  const groups = await tx.$queryRaw<AttributionGroup[]>`
    WITH invoice_values AS (
      SELECT i.id, i.organization_id, i.branch_id, i.patient_id, o.currency,
        COALESCE(e.provider_id, tp.provider_id, ap.provider_id) AS legacy_provider_id,
        CASE WHEN i.financial_provider_source IS NOT NULL THEN i.financial_provider_id
          ELSE COALESCE(e.provider_id, tp.provider_id, ap.provider_id) END AS snapshot_provider_id,
        i.patient_total + i.insurer_total AS billed_total,
        i.credit_patient + i.credit_insurer AS credited_total,
        COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id = i.id AND p.kind = 'payment' AND p.status = 'completed'), 0) AS collected_total,
        COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id = i.id AND p.kind = 'refund' AND p.status = 'completed'), 0) AS refunded_total
      FROM invoices i
      JOIN organizations o ON o.id = i.organization_id
      LEFT JOIN encounters e ON e.id = i.encounter_id
      LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
      LEFT JOIN appointments ap ON ap.id = i.appointment_id
    ), attribution_rows AS (
      SELECT 'legacy_parent'::text AS basis, organization_id, branch_id, patient_id, currency,
        legacy_provider_id AS provider_id, id, billed_total, credited_total, collected_total, refunded_total
      FROM invoice_values
      UNION ALL
      SELECT 'recorded_snapshot'::text AS basis, organization_id, branch_id, patient_id, currency,
        snapshot_provider_id AS provider_id, id, billed_total, credited_total, collected_total, refunded_total
      FROM invoice_values
    )
    SELECT basis AS basis, organization_id::text AS organization_id, branch_id::text AS branch_id,
      patient_id::text AS patient_id, currency, provider_id::text AS provider_id,
      count(*)::int AS invoice_count, array_agg(id::text ORDER BY id::text) AS invoice_ids,
      sum(billed_total)::text AS billed_total, sum(credited_total)::text AS credited_total,
      sum(collected_total)::text AS collected_total, sum(refunded_total)::text AS refunded_total
    FROM attribution_rows
    GROUP BY basis, organization_id, branch_id, patient_id, currency, provider_id
    ORDER BY organization_id, branch_id, patient_id, currency, provider_id NULLS FIRST, basis`;

  const mismatches = await tx.$queryRaw<AttributionMismatch[]>`
    SELECT i.id::text AS invoice_id, i.organization_id::text AS organization_id,
      i.branch_id::text AS branch_id, i.patient_id::text AS patient_id, o.currency,
      COALESCE(e.provider_id, tp.provider_id, ap.provider_id)::text AS legacy_provider_id,
      (CASE WHEN i.financial_provider_source IS NOT NULL THEN i.financial_provider_id
        ELSE COALESCE(e.provider_id, tp.provider_id, ap.provider_id) END)::text AS snapshot_provider_id,
      i.financial_provider_source::text AS financial_provider_source,
      (i.patient_total + i.insurer_total)::text AS billed_total,
      (i.credit_patient + i.credit_insurer)::text AS credited_total,
      COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id = i.id AND p.kind = 'payment' AND p.status = 'completed'), 0)::text AS collected_total,
      COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id = i.id AND p.kind = 'refund' AND p.status = 'completed'), 0)::text AS refunded_total
    FROM invoices i
    JOIN organizations o ON o.id = i.organization_id
    LEFT JOIN encounters e ON e.id = i.encounter_id
    LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id
    LEFT JOIN appointments ap ON ap.id = i.appointment_id
    WHERE COALESCE(e.provider_id, tp.provider_id, ap.provider_id) IS DISTINCT FROM
      CASE WHEN i.financial_provider_source IS NOT NULL THEN i.financial_provider_id
        ELSE COALESCE(e.provider_id, tp.provider_id, ap.provider_id) END
    ORDER BY i.organization_id, i.branch_id, i.patient_id, i.id`;

  return {
    generated_at: new Date().toISOString(),
    invoice_count: groups.reduce((sum, group) => sum + group.invoice_count, 0) / 2,
    parity: mismatches.length === 0,
    group_count: groups.length,
    groups,
    mismatches,
  };
}, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

const main = async () => {
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const report = await invoiceAttributionReport(db);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(`Invoices compared: ${report.invoice_count}`);
    console.log(`Attribution groups: ${report.group_count}`);
    console.log(`Attribution parity: ${report.parity ? 'PASS' : 'MISMATCHES FOUND'}`);
    console.log(`Mismatching invoices: ${report.mismatches.length}`);
    if (report.parity) console.log('No invoice attribution differences found. Use --json for full group details.');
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
