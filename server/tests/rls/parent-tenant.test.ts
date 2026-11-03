import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * Audit C1-08 (closed by migration 20261103210000_parent_tenant_guards; was `it.failing` on the F1 branch while the gap was open): a child row
 * of organisation B must not point at a parent of organisation A. The policy only checks the child's own `organization_id` (and a trigger fills
 * it from its parent), and a foreign key says "the parent exists", not "the parent is mine" - so every single-column foreign key between two
 * clinic tables now has an AFTER ROW guard trigger `ptg_*` (see the migration for why a trigger and not composite keys).
 *
 * Three things are checked: (1) the catalogue - no eligible foreign key lacks its guard (a later migration that adds a foreign key must call
 * `SELECT public.ensure_parent_tenant_guards();` or this fails, naming the key), (2) no multi-column key slipped past the migration's filter,
 * (3) behaviour - a real insert and a real update that cross organisations are refused, and the same insert inside one organisation succeeds
 * (so a refusal can only come from the parent check).
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const as = <T>(organizationId: string, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });
const REFUSED = /parent_tenant_mismatch|row-level security|violates|foreign key/i;

let a: SeededContext;
let bOrganizationId: string;
let invoiceOfA: string;
let patientOfA: string;

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  bOrganizationId = (await prisma.organization.create({ data: { name: 'Clinic B', slug: 'clinic-b' } })).id;
  patientOfA = (await prisma.patient.create({ data: { branch_id: a.branchId, patient_number: 'PA-P', first_name: 'A', last_name: 'Patient', phone: '+966500000012' } })).id;
  invoiceOfA = (await prisma.invoice.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patientOfA, status: 'draft', subtotal: 0, total: 0, balance_due: 0 } as never })).id;
});
afterAll(async () => {
  await app.$disconnect();
  await disconnectDb();
});

/** The migration's own filter, read from the live catalogue: single-column keys between two tables that both carry a NOT NULL organization_id. */
const ELIGIBLE = `
  SELECT c.conname, cl.relname AS child, ch.attname AS child_column, pl.relname AS parent,
         'ptg_' || left(cl.relname || '_' || ch.attname, 40) || '_' || left(md5(c.conname), 8) AS guard
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace cn ON cn.oid = cl.relnamespace AND cn.nspname = 'public'
    JOIN pg_class pl ON pl.oid = c.confrelid
    JOIN pg_namespace pn ON pn.oid = pl.relnamespace AND pn.nspname = 'public'
    JOIN pg_attribute ch ON ch.attrelid = c.conrelid AND ch.attnum = c.conkey[1]
   WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND ch.attname <> 'organization_id'
     AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)
     AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)`;

describe('every foreign key between clinic tables has a parent-tenant guard (C1-08)', () => {
  it('the catalogue holds a good number of eligible keys (the query itself is not matching nothing)', async () => {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM (${ELIGIBLE}) e`);
    expect(Number(rows[0].n)).toBeGreaterThan(100);
  });

  it('no eligible foreign key lacks its guard trigger', async () => {
    const missing = await prisma.$queryRawUnsafe<{ child: string; child_column: string; parent: string }[]>(
      `SELECT e.child, e.child_column, e.parent FROM (${ELIGIBLE}) e
        WHERE NOT EXISTS (
          SELECT 1 FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
           WHERE NOT tg.tgisinternal AND tg.tgname = e.guard AND cl.relname = e.child)
        ORDER BY e.child, e.child_column`,
    );
    // A non-empty list names each key: add `SELECT public.ensure_parent_tenant_guards();` to the migration that created it.
    expect(missing.map((m) => `${m.child}.${m.child_column} -> ${m.parent}`)).toEqual([]);
  });

  it('no multi-column foreign key between clinic tables exists (the guards only cover single-column keys)', async () => {
    const rows = await prisma.$queryRawUnsafe<{ conname: string; child: string }[]>(
      `SELECT c.conname, cl.relname AS child FROM pg_constraint c
         JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
         JOIN pg_class pl ON pl.oid = c.confrelid
        WHERE c.contype = 'f' AND array_length(c.conkey, 1) > 1
          AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id')
          AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'organization_id')`,
    );
    expect(rows).toEqual([]);
  });
});

describe('a child of clinic B cannot point at a parent of clinic A (C1-08)', () => {
  const item = (organizationId: string, invoiceId: string) => (tx: PrismaClient) =>
    tx.invoiceItem.create({ data: { organization_id: organizationId, invoice_id: invoiceId, description: 'Smuggled', quantity: 1, unit_price: 1, total: 1 } as never });

  it("control: under A's own organisation the same item is accepted", async () => {
    await expect(as(a.organizationId, item(a.organizationId, invoiceOfA))).resolves.toBeTruthy();
  });

  it("an insert: invoice_items in B pointing at A's invoice is refused", async () => {
    await expect(as(bOrganizationId, item(bOrganizationId, invoiceOfA))).rejects.toThrow(REFUSED);
  });

  it('the owner connection (no row-level security) is refused too: the organisation comparison, not the policy, does it', async () => {
    await expect(
      prisma.invoiceItem.create({ data: { organization_id: bOrganizationId, invoice_id: invoiceOfA, description: 'Smuggled', quantity: 1, unit_price: 1, total: 1 } as never }),
    ).rejects.toThrow(/parent_tenant_mismatch/);
  });

  it("an update: moving A's item into B (organization_id) while it points at A's invoice is refused, and the row stays A's", async () => {
    const own = await prisma.invoiceItem.create({ data: { organization_id: a.organizationId, invoice_id: invoiceOfA, description: 'Own', quantity: 1, unit_price: 1, total: 1 } as never });
    await expect(prisma.$executeRaw`UPDATE invoice_items SET organization_id = ${bOrganizationId}::uuid WHERE id = ${own.id}::uuid`).rejects.toThrow(/parent_tenant_mismatch/);
    const after = await prisma.invoiceItem.findUnique({ where: { id: own.id } });
    expect((after as unknown as { organization_id: string }).organization_id).toBe(a.organizationId);
  });
});
