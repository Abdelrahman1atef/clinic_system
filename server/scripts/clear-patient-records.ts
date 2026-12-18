import dotenv from 'dotenv';
dotenv.config();

import { assertCleanupDatabase, assertNotProduction } from '../src/shared/deployment';
import { assertNoPermanentTables, permanentRecordsHeld, permanentRecordsRefusal } from '../src/shared/permanent-tables';
import prisma from '../src/config/db';
import { bypassDb } from '../src/config/db-bypass';
import { env } from '../src/config/env';
import { keyBelongsTo, storage } from '../src/shared/storage';
import { runAsOrganization } from '../src/shared/request-context';
import { KEPT_COUNTERS, clearOrder, outsideLinkList } from './clear-scope';

// Render cleanup requires the controller's explicit opt-in and a Render-hosted database URL.
assertNotProduction('clear-patient-records');
assertCleanupDatabase('clear-patient-records');
// #218, decided by the owner on 2026-12-18: no flag and no per-caller declaration, and the check lives here so it stops the person running this command
// and not only the person editing a test. Two nets: this one fires if a permanent table is ever added back to the cleanup's list (a code change, which is
// what should be loud), and the data check inside `main()` fires for a clinic that actually holds one.
assertNoPermanentTables(clearOrder());

type Delegate = { deleteMany(args: object): Promise<{ count: number }>; updateMany(args: object): Promise<{ count: number }> };
const delegate = (model: string): Delegate => {
  const value = (prisma as unknown as Record<string, Delegate | undefined>)[model[0].toLowerCase() + model.slice(1)];
  if (!value) throw new Error(`No Prisma delegate for ${model}`);
  return value;
};

async function main() {
  const organizations = await prisma.organization.findMany({
    select: { id: true, name: true, slug: true },
    orderBy: { name: 'asc' },
  });
  if (organizations.length === 0) throw new Error('No clinics found.');
  console.log('Clinics:');
  organizations.forEach((clinic, index) => console.log(`${index + 1}. ${clinic.name} [${clinic.slug}] (${clinic.id})`));
  const selection = (await prompt('Enter the exact clinic ID to clear, or 0 to cancel: ')).trim();
  if (selection === '0') return console.log('Cancelled.');
  const clinic = organizations.find(({ id }) => id === selection);
  if (!clinic) throw new Error('Clinic ID did not match one of the listed clinics.');

  const confirmation = (await prompt(`Type CLEAR ${clinic.slug} to remove its visits, money, patient records and files: `)).trim();
  if (confirmation !== `CLEAR ${clinic.slug}`) return console.log('Confirmation did not match. Cancelled.');

  // #218, decided 2026-12-18: the refusal is conditional on the data, not on the schema or on the list. A clinic that holds a signed e-invoice document
  // cannot be cleared - the document cannot be deleted (the migration's trigger keeps it immutable), its invoice cannot be deleted while the row points at
  // it (`ON DELETE RESTRICT`), and it cannot be left linkless (`einvoice_documents_source_check` requires one of invoice_id/credit_note_id). So the run
  // stops here, by name, before a single row is touched; a clinic that holds none is cleared as it always was.
  // Only the permanent tables whose rows point at something this cleanup deletes can block it. The audit trails are on the permanent list too, and a
  // clinic always holds them - the cleanup does not touch them, so counting them here would refuse every clinic for a reason that is not about them.
  // Read on the owner connection, not the application one: under row-level security the app role sees nothing for an organisation it has not been scoped
  // to, so the same query returns "no permanent records" and the run walks into the foreign-key error instead of refusing (#218 review, measured).
  // The four the database will not let this tool delete: the signed e-invoice document (immutable, RESTRICT, source check), the advance application and the
  // insurer adjudication (triggers that raise on every delete), and the allocation plus its lines (exempt only inside the audited tenant erasure). #244.
  const held = await permanentRecordsHeld(bypassDb, clinic.id, [
    'einvoice_documents',
    'care_episode_assignment_history',
    'patient_advance_applications',
    'insurer_adjudications',
    'treatment_plan_allocations',
  ]);
  const heldRefusal = permanentRecordsRefusal(held);
  if (heldRefusal) throw new Error(heldRefusal);

  // #244: the schema says which links exist; only the rows say whether one blocks **this** clinic. Ask the database, on the owner connection, for the rows in
  // each staying model that points at something this run deletes - a link with no rows is not a link, and answering from the schema is how the tool refused
  // every clinic for a week while holding nothing.
  const blocking: string[] = [];
  for (const link of outsideLinkList().filter((entry) => entry.required)) {
    const delegate = (bypassDb as unknown as Record<string, { count?: (args: object) => Promise<number> }>)[link.model[0].toLowerCase() + link.model.slice(1)];
    if (!delegate?.count) {
      blocking.push(`${link.model} (not readable here) -> ${link.target}`);
      continue;
    }
    const rows = await delegate.count({ where: { organization_id: clinic.id } });
    if (rows > 0) blocking.push(`${link.model}: ${rows} rows -> ${link.target}`);
  }
  if (blocking.length > 0) throw new Error(`A record that stays points to one being cleared: ${blocking.join('; ')}. Nothing was deleted.`);

  let fileKeys: string[] = [];
  await runAsOrganization(clinic.id, async () => {
    // Uploaded documents and patient photos: their files are removed after the records are gone.
    const documents = await prisma.document.findMany({ where: { organization_id: clinic.id }, select: { file_path: true } });
    const photos = await prisma.patient.findMany({ where: { organization_id: clinic.id, photo_key: { not: null } }, select: { photo_key: true } });
    fileKeys = [...documents.map((d) => d.file_path), ...photos.map((p) => p.photo_key)]
      .filter((key): key is string => typeof key === 'string' && key.length > 0 && keyBelongsTo(key, clinic.id));
    await prisma.$transaction(async (tx) => {
      const db = tx as unknown as Record<string, Delegate>;
      const counts: string[] = [];
      // Return requests go first: an approved one must name its credit note (CHECK), so its link cannot be emptied.
      // Other tables point at the cleared rows with optional links that the database sets to null on delete.
      const order = ['ProcedureReturnRequest', ...clearOrder().filter((model) => model !== 'ProcedureReturnRequest')];
      for (const model of order) {
        const { count } = await db[model[0].toLowerCase() + model.slice(1)].deleteMany({ where: { organization_id: clinic.id } });
        if (count > 0) counts.push(`${model}: ${count}`);
      }
      await tx.patient.updateMany({ where: { organization_id: clinic.id, photo_key: { not: null } }, data: { photo_key: null, photo_bytes: null } });
      // Numbering starts again; only patient numbers keep going.
      const counters = await tx.sequenceCounter.findMany({ where: { organization_id: clinic.id }, select: { name: true } });
      const reset = counters.map(({ name }) => name).filter((name) => !KEPT_COUNTERS(name));
      if (reset.length > 0) await tx.sequenceCounter.deleteMany({ where: { organization_id: clinic.id, name: { in: reset } } });
      console.log(`Removed -> ${counts.join(', ') || 'nothing to remove'}. Numbering reset: ${reset.join(', ') || 'none'}.`);
    }, { timeout: 10 * 60 * 1000, maxWait: 30 * 1000 }); // many deletes over a remote database: far above the 5 s default
  });
  let removed = 0;
  const failed: string[] = [];
  for (const key of new Set(fileKeys)) {
    try { await storage().remove(key); removed++; } catch { failed.push(key); }
  }
  console.log(`Files removed: ${removed} of ${new Set(fileKeys).size} (storage driver: ${env.STORAGE_DRIVER}).${failed.length ? ` Could not remove ${failed.length}.` : ''}`);
  if (env.STORAGE_DRIVER !== 's3' && fileKeys.length > 0) console.log('Warning: the storage driver here is not S3, so files stored on Render were not touched. Set the S3 settings in server/.env to remove them.');
  console.log(`Records cleared for ${clinic.name}. Patients, staff, services, setup and audit history were kept.`);
}

function prompt(question: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(question);
    process.stdin.resume();
    process.stdin.once('data', (value) => { process.stdin.pause(); resolve(value.toString().replace(/[\r\n]+$/, '')); });
  });
}

main()
  .catch((error) => { console.error('Cleanup refused or failed:', error instanceof Error ? error.message : String(error)); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
