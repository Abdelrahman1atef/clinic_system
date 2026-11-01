import dotenv from 'dotenv';
dotenv.config();

import { assertLocalDatabase, assertNotProduction } from '../src/shared/deployment';

// Ensure this script does not execute in production - and never against a database that is not on this machine (C1-15)
assertNotProduction('clear-patient-records');
assertLocalDatabase('clear-patient-records');

// 028: dev data tools span organisations — the audited bypass client (scripts are allow-listed); service calls run as the organisation.
import prisma from '../src/config/db-bypass';
import { runAsOrganization } from '../src/shared/request-context';

async function main() {
  console.log('Starting patient and visit record cleanup...');

  // Using Raw TRUNCATE with CASCADE in PostgreSQL for clean deletion of all operational patient & visit data
  // while preserving Clinical Catalogue, Services, System Configuration, Organization, Branch, Users, Roles, etc.

  const tablesToTruncate = [
    'campaign_recipients',
    'campaigns',
    'saved_segments',
    'marketing_consents',
    'messages',
    'notifications',
    'insurer_payment_allocations',
    'insurer_payments',
    'credit_notes',
    'payments',
    'invoice_items',
    'invoices',
    'patient_coverages',
    'finding_suggestion_dismissals',
    'visit_intakes',
    'microbiology_samples',
    'perio_sites',
    'perio_tooth_readings',
    'perio_assessments',
    'perio_exams',
    'documents',
    'planned_procedures',
    'treatment_phases',
    'treatment_plans',
    'tooth_procedures',
    'tooth_conditions',
    'tooth_records',
    'dental_charts',
    'procedures',
    'diagnoses',
    'encounters',
    'waitlist_entries',
    'appointments',
    'patient_imports',
    'clinical_imports',
    'patients',
    'sequence_counters'
  ]; // C1-15: `audit_logs` is not listed any more - the audit trail is immutable (spec §17), and TRUNCATE would skip its row-level guard

  await prisma.$transaction(async (tx) => {
    // Truncate specified tables using raw SQL query safely
    const truncateQuery = `TRUNCATE TABLE ${tablesToTruncate.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE;`;
    await tx.$executeRawUnsafe(truncateQuery);
  });

  console.log('Successfully cleared all patient records, visits, appointments, dental charts, treatment plans, invoices, and logs!');
  console.log('Preserved: Clinical Catalogue, Services, Organization, Branch, Users, System Roles & Permissions, Templates & Settings.');
}

main()
  .catch((e) => {
    console.error('Error clearing records:', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
