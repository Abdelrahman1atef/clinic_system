import dotenv from 'dotenv';
dotenv.config();

import { assertLocalDatabase, assertNotProduction } from '../src/shared/deployment';
import prisma from '../src/config/db';
import { runAsOrganization } from '../src/shared/request-context';
import { deletionOrder, keptReferencesToClear, optionalLinksToClear } from '../src/shared/tenant-tables';

// Data cleanup is permitted only on a local database. Keep this guard even when invoked through the Render controller.
assertNotProduction('clear-patient-records');
assertLocalDatabase('clear-patient-records');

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

  const confirmation = (await prompt(`Type CLEAR ${clinic.slug} to remove its operational data: `)).trim();
  if (confirmation !== `CLEAR ${clinic.slug}`) return console.log('Confirmation did not match. Cancelled.');

  await runAsOrganization(clinic.id, async () => {
    await prisma.$transaction(async (tx) => {
      for (const { model, columns } of [...optionalLinksToClear(), ...keptReferencesToClear()]) {
        for (const column of columns) {
          await (tx as unknown as Record<string, Delegate>)[model[0].toLowerCase() + model.slice(1)].updateMany({
            where: { organization_id: clinic.id, [column]: { not: null } }, data: { [column]: null },
          });
        }
      }
      for (const model of deletionOrder()) {
        // The fresh-start reset preserves staff, patient records, clinic services and setup. It removes visits,
        // appointments, billing, communications and other operational records using the tenant deletion ordering.
        if (['Patient', 'User', 'Identity', 'Service', 'Role', 'RolePermission', 'UserRole', 'Room', 'WorkingHours', 'Holiday', 'ProviderSchedule', 'ServiceCategory', 'InsuranceCompany', 'MessageTemplate', 'MessageAutomation', 'ClinicalCatalogItem', 'DrugCatalogItem', 'PrescriptionSet', 'TextSuggestion', 'VisitDocumentTemplate', 'EInvoiceSettings', 'EInvoiceUnit', 'DermProcedureSettings'].includes(model)) continue;
        await (tx as unknown as Record<string, Delegate>)[model[0].toLowerCase() + model.slice(1)].deleteMany({ where: { organization_id: clinic.id } });
      }
    });
  });
  console.log(`Operational records cleared for ${clinic.name}. Patients, users, services, setup, and immutable audit history were preserved.`);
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
