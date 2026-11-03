import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * F1 (audit C1-05 proposal 2, finding C1-08 - OPEN): a child row of organisation B must not point at a parent of organisation A. The policy
 * only checks the child's own `organization_id` (and a trigger fills it from its parent), so today the database accepts such a row:
 * a foreign key says "the parent exists", not "the parent is mine". Composite foreign keys (planned, C1-08) will close it.
 *
 * Written as `it.failing`: the suite passes while the gap is open, and the day the composite keys land the same cases start passing - Jest
 * then reports them as unexpected passes, which is the cue to turn `it.failing` into `it`. Each case is checked to be a real attempt (the
 * same insert under the parent's own organisation succeeds) so a refusal can only come from the parent check.
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const as = <T>(organizationId: string, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });
const REFUSED = /row-level security|violates|permission denied|foreign key|organization/i;

let a: SeededContext;
let bOrganizationId: string;
let invoiceOfA: string;
let patientOfA: string;

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  bOrganizationId = (await prisma.organization.create({ data: { name: 'Clinic B', slug: 'clinic-b' } })).id;
  patientOfA = (await prisma.patient.create({ data: { branch_id: a.branchId, patient_number: 'PA-P', first_name: 'A', last_name: 'Patient', phone: '+966500000012' } })).id;
  invoiceOfA = (await prisma.invoice.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patientOfA, created_by: a.userId, invoice_date: new Date(), status: 'draft', subtotal: 0, total: 0 } as never })).id;
});
afterAll(async () => {
  await app.$disconnect();
  await disconnectDb();
});

describe('a child of clinic B cannot point at a parent of clinic A (C1-08, open)', () => {
  const item = (organizationId: string, invoiceId: string) => (tx: PrismaClient) =>
    tx.invoiceItem.create({ data: { organization_id: organizationId, invoice_id: invoiceId, description: 'Smuggled', quantity: 1, unit_price: 1, total: 1 } as never });

  it('control: under A\'s own organisation the same item is accepted', async () => {
    await expect(as(a.organizationId, item(a.organizationId, invoiceOfA))).resolves.toBeTruthy();
  });

  it.failing('invoice_items in B pointing at A\'s invoice are refused', async () => {
    await expect(as(bOrganizationId, item(bOrganizationId, invoiceOfA))).rejects.toThrow(REFUSED);
  });
});
